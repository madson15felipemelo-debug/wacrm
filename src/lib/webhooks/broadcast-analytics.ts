// ============================================================
// Selective Broadcast Analytical Webhook Dispatcher
//
// Streams the exact fields shown in "Envio Analítico de Disparos"
// ONLY for broadcasts explicitly linked to a webhook endpoint
// (`broadcasts.webhook_endpoint_id`), or to endpoints explicitly
// configured with `broadcast_scope = 'all'`.
//
// Performance & safety guarantees:
//   - Zero-leak default: broadcasts with `webhook_endpoint_id IS NULL`
//     exit early with zero extra contact/CPF/channel queries unless an
//     account explicitly created a `broadcast_scope = 'all'` endpoint.
//   - Never throws: safe to call inside Next.js `after()` callbacks
//     or best-effort post-send hooks without delaying or breaking sends.
//   - Graceful pre-migration fallback if migration 049 isn't applied yet.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  deliverToSpecificEndpoint,
  type DeliverableEndpointRow,
} from '@/lib/webhooks/deliver';
import type { WebhookEvent } from '@/lib/webhooks/events';
import { fetchAllRows, fetchByIdsInChunks } from '@/lib/supabase/fetch-all';

export interface BroadcastAnalyticalWebhookData {
  recipient_id: string;
  broadcast_id: string;
  batch_name: string;
  template_name: string;
  template_language: string;
  whatsapp_channel: {
    config_id: string | null;
    label: string | null;
    bm_name: string | null;
    display_phone: string | null;
  };
  contact: {
    id: string | null;
    name: string;
    phone: string;
    cpf_cnpj: string | null;
  };
  whatsapp_message_id: string | null;
  delivery_status: string;
  delivery_status_label: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  url_clicked: boolean;
  clicked_at: string | null;
  click_count: number;
  replied_at: string | null;
  first_reply_text: string | null;
  error_detail: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  replied: 'Respondido pelo Devedor',
  read: 'Visualizado (Lido)',
  delivered: 'Entregue no Aparelho',
  sent: 'Enviado à Meta',
  pending: 'Na Fila de Disparo',
  failed: 'Falha na Entrega',
};

function formatCpfCnpj(raw: string | null | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length === 14) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  return trimmed;
}

export function mapBroadcastStatusToWebhookEvent(status: string): WebhookEvent | null {
  switch (status) {
    case 'sent':
      return 'broadcast.sent';
    case 'delivered':
      return 'broadcast.delivered';
    case 'read':
      return 'broadcast.read';
    case 'replied':
      return 'broadcast.replied';
    case 'failed':
      return 'broadcast.failed';
    default:
      return null;
  }
}

export function buildSampleBroadcastAnalyticalData(): BroadcastAnalyticalWebhookData {
  const nowIso = new Date().toISOString();
  return {
    recipient_id: '00000000-0000-4000-8000-000000000001',
    broadcast_id: '00000000-0000-4000-8000-000000000002',
    batch_name: 'TESTE_WEBHOOK_ANALITICO',
    template_name: 'aviso_regularizacao_oficial',
    template_language: 'pt_BR',
    whatsapp_channel: {
      config_id: '00000000-0000-4000-8000-000000000003',
      label: 'Linha Principal',
      bm_name: 'BM Oficial',
      display_phone: '+55 47 8845-9429',
    },
    contact: {
      id: '00000000-0000-4000-8000-000000000004',
      name: 'Contato de Teste (Webhook)',
      phone: '5547999999999',
      cpf_cnpj: '000.000.000-00',
    },
    whatsapp_message_id: 'wamid.test_payload_lm_core',
    delivery_status: 'delivered',
    delivery_status_label: 'Entregue no Aparelho',
    sent_at: nowIso,
    delivered_at: nowIso,
    read_at: null,
    url_clicked: false,
    clicked_at: null,
    click_count: 0,
    replied_at: null,
    first_reply_text: null,
    error_detail: null,
  };
}

interface EndpointTargetRow extends DeliverableEndpointRow {
  events: string[] | null;
  broadcast_scope?: string | null;
}

async function resolveTargetEndpointsForBroadcast(
  db: SupabaseClient,
  accountId: string,
  broadcastWebhookEndpointId: string | null,
  event: WebhookEvent,
): Promise<DeliverableEndpointRow[]> {
  // Query active endpoints for this account subscribed to `event`.
  // Try with `broadcast_scope` (migration 049), fallback gracefully if pre-049.
  let rows: EndpointTargetRow[] = [];
  const res = await db
    .from('webhook_endpoints')
    .select('id, url, secret, events, broadcast_scope')
    .eq('account_id', accountId)
    .eq('is_active', true)
    .contains('events', [event]);

  if (res.error && /broadcast_scope/i.test(res.error.message)) {
    // Pre-049 fallback: only deliver if explicit broadcastWebhookEndpointId was provided
    if (!broadcastWebhookEndpointId) return [];
    const fallback = await db
      .from('webhook_endpoints')
      .select('id, url, secret, events')
      .eq('account_id', accountId)
      .eq('id', broadcastWebhookEndpointId)
      .eq('is_active', true)
      .contains('events', [event]);
    rows = (fallback.data ?? []) as EndpointTargetRow[];
  } else if (!res.error) {
    rows = (res.data ?? []) as EndpointTargetRow[];
  }

  return rows.filter((ep) => {
    const scope = ep.broadcast_scope === 'all' ? 'all' : 'selected';
    if (scope === 'all') return true;
    return Boolean(broadcastWebhookEndpointId && ep.id === broadcastWebhookEndpointId);
  });
}

async function resolveContactCpf(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<string | null> {
  const { data: fields } = await db
    .from('custom_fields')
    .select('id, field_name')
    .eq('account_id', accountId);

  const cpfFieldIds = ((fields ?? []) as { id: string; field_name: string }[])
    .filter((f) => /cpf|cnpj|documento/i.test(String(f.field_name || '')))
    .map((f) => f.id);

  if (cpfFieldIds.length > 0) {
    const { data: vals } = await db
      .from('contact_custom_values')
      .select('value')
      .eq('contact_id', contactId)
      .in('custom_field_id', cpfFieldIds)
      .limit(1);

    const formatted = formatCpfCnpj((vals?.[0] as { value?: string } | undefined)?.value);
    if (formatted) return formatted;
  }

  const { data: audit } = await db
    .from('distribution_audit_logs')
    .select('cpf')
    .eq('contact_id', contactId)
    .not('cpf', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1);

  return formatCpfCnpj((audit?.[0] as { cpf?: string } | undefined)?.cpf);
}

/**
 * Emit a single real-time broadcast analytical event for one `broadcast_recipients.id`.
 * Fast-exits immediately if the broadcast has no eligible webhook endpoint.
 * Never throws.
 */
export async function dispatchBroadcastAnalyticalEvent(
  db: SupabaseClient,
  params: {
    recipientId: string;
    event: WebhookEvent;
    statusOverride?: string | null;
    messageIdOverride?: string | null;
    firstReplyTextOverride?: string | null;
    errorOverride?: string | null;
  },
): Promise<void> {
  try {
    // 1. Load recipient + broadcast header (including webhook_endpoint_id)
    let recRes = await db
      .from('broadcast_recipients')
      .select(
        'id, broadcast_id, contact_id, status, sent_at, delivered_at, read_at, replied_at, clicked_at, click_count, error_message, whatsapp_message_id, created_at, contact:contacts(id, name, phone), broadcast:broadcasts!inner(id, account_id, name, template_name, template_language, whatsapp_config_id, webhook_endpoint_id)',
      )
      .eq('id', params.recipientId)
      .maybeSingle();

    if (recRes.error && /webhook_endpoint_id|clicked_at|click_count/i.test(recRes.error.message)) {
      // Migration 049 not applied yet — skip quietly without breaking anything
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row = recRes.data as any;
    if (!row?.broadcast?.account_id) return;

    const accountId = row.broadcast.account_id as string;
    const broadcastWebhookId = (row.broadcast.webhook_endpoint_id as string | null) ?? null;

    // 2. Selective routing check — exits immediately for non-selected campaigns!
    const targets = await resolveTargetEndpointsForBroadcast(
      db,
      accountId,
      broadcastWebhookId,
      params.event,
    );
    if (targets.length === 0) return;

    // 3. Enrich with channel metadata + CPF + first reply (only when at least 1 target exists!)
    const contactId = (row.contact_id || row.contact?.id) as string | null;
    const configId = (row.broadcast.whatsapp_config_id as string | null) ?? null;

    const [channelRes, cpfCnpj] = await Promise.all([
      configId
        ? db
            .from('whatsapp_config')
            .select('id, label, bm_name, display_phone')
            .eq('id', configId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      contactId ? resolveContactCpf(db, accountId, contactId) : Promise.resolve(null),
    ]);

    const ch = (channelRes?.data as {
      id?: string;
      label?: string | null;
      bm_name?: string | null;
      display_phone?: string | null;
    } | null) ?? null;

    const status = String(params.statusOverride || row.status || 'pending');
    const clickCount = Number(row.click_count || 0);
    const hasClicked = Boolean(row.clicked_at) || clickCount > 0;
    const nowIso = new Date().toISOString();

    const payloadData: BroadcastAnalyticalWebhookData = {
      recipient_id: row.id as string,
      broadcast_id: row.broadcast.id as string,
      batch_name: (row.broadcast.name as string) || 'Disparo',
      template_name: (row.broadcast.template_name as string) || '',
      template_language: (row.broadcast.template_language as string) || 'pt_BR',
      whatsapp_channel: {
        config_id: ch?.id ?? configId,
        label: ch?.label ?? null,
        bm_name: ch?.bm_name ?? null,
        display_phone: ch?.display_phone ?? null,
      },
      contact: {
        id: contactId,
        name: (row.contact?.name as string) || 'Contato',
        phone: (row.contact?.phone as string) || '',
        cpf_cnpj: cpfCnpj,
      },
      whatsapp_message_id:
        params.messageIdOverride ?? (row.whatsapp_message_id as string | null) ?? null,
      delivery_status: status,
      delivery_status_label: STATUS_LABELS[status] ?? status,
      sent_at:
        (row.sent_at as string | null) ??
        (status === 'sent' ? nowIso : null),
      delivered_at: (row.delivered_at as string | null) ?? null,
      read_at: (row.read_at as string | null) ?? null,
      url_clicked: hasClicked,
      clicked_at: (row.clicked_at as string | null) ?? null,
      click_count: clickCount,
      replied_at: (row.replied_at as string | null) ?? null,
      first_reply_text: params.firstReplyTextOverride ?? null,
      error_detail: params.errorOverride ?? (row.error_message as string | null) ?? null,
    };

    await Promise.allSettled(
      targets.map((ep) =>
        deliverToSpecificEndpoint(db, ep, accountId, params.event, payloadData),
      ),
    );
  } catch (err) {
    console.error('[webhooks/broadcast-analytics] dispatch error:', err);
  }
}

/**
 * Manual on-demand batch push of ALL analytical rows for ONE specific broadcast
 * to ONE chosen webhook endpoint. Reuses the exact same JSON schema as real-time
 * events (`broadcast.analytical_snapshot`) so the receiver only needs 1 mapping.
 */
export async function pushBroadcastBatchToWebhook(
  db: SupabaseClient,
  params: {
    accountId: string;
    broadcastId: string;
    endpoint: DeliverableEndpointRow;
  },
): Promise<{
  total: number;
  delivered: number;
  failed: number;
  lastError: string | null;
}> {
  const { accountId, broadcastId, endpoint } = params;

  const { data: broadcast, error: bErr } = await db
    .from('broadcasts')
    .select('id, account_id, name, template_name, template_language, whatsapp_config_id')
    .eq('id', broadcastId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (bErr || !broadcast) {
    throw new Error('Disparo não encontrado.');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recipsRes = await fetchAllRows<any>((from, to) =>
    db
      .from('broadcast_recipients')
      .select(
        'id, contact_id, status, sent_at, delivered_at, read_at, replied_at, clicked_at, click_count, error_message, whatsapp_message_id, created_at, contact:contacts(id, name, phone)',
      )
      .eq('broadcast_id', broadcastId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to),
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recips = (recipsRes.data ?? []) as any[];
  if (recips.length === 0) {
    return { total: 0, delivered: 0, failed: 0, lastError: null };
  }

  const contactIds = Array.from(
    new Set(
      recips
        .map((r) => (r.contact_id || r.contact?.id) as string | undefined)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const [channelRes, customFieldsRes] = await Promise.all([
    broadcast.whatsapp_config_id
      ? db
          .from('whatsapp_config')
          .select('id, label, bm_name, display_phone')
          .eq('id', broadcast.whatsapp_config_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    db.from('custom_fields').select('id, field_name').eq('account_id', accountId),
  ]);

  const cpfFieldIds = ((customFieldsRes.data ?? []) as { id: string; field_name: string }[])
    .filter((f) => /cpf|cnpj|documento/i.test(String(f.field_name || '')))
    .map((f) => f.id);

  const [convRes, cpfValsRes, cpfAuditRes] = await Promise.all([
    fetchByIdsInChunks(contactIds, (chunk, from, to) =>
      db
        .from('conversations')
        .select('id, contact_id')
        .eq('account_id', accountId)
        .in('contact_id', chunk)
        .order('id', { ascending: true })
        .range(from, to),
    ),
    cpfFieldIds.length > 0
      ? fetchByIdsInChunks(contactIds, (chunk, from, to) =>
          db
            .from('contact_custom_values')
            .select('contact_id, value')
            .in('contact_id', chunk)
            .in('custom_field_id', cpfFieldIds)
            .order('contact_id', { ascending: true })
            .range(from, to),
        )
      : Promise.resolve({ data: [], error: null }),
    fetchByIdsInChunks(contactIds, (chunk, from, to) =>
      db
        .from('distribution_audit_logs')
        .select('contact_id, cpf, created_at')
        .in('contact_id', chunk)
        .not('cpf', 'is', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
  ]);

  const cpfByContact = new Map<string, string>();
  for (const row of (cpfValsRes.data ?? []) as { contact_id?: string; value?: string }[]) {
    if (!row.contact_id || cpfByContact.has(row.contact_id)) continue;
    const fmt = formatCpfCnpj(row.value);
    if (fmt) cpfByContact.set(row.contact_id, fmt);
  }
  for (const row of (cpfAuditRes.data ?? []) as { contact_id?: string; cpf?: string }[]) {
    if (!row.contact_id || cpfByContact.has(row.contact_id)) continue;
    const fmt = formatCpfCnpj(row.cpf);
    if (fmt) cpfByContact.set(row.contact_id, fmt);
  }

  // First inbound reply per contact after the broadcast send
  const convToContact = new Map<string, string>();
  const convIds: string[] = [];
  for (const c of (convRes.data ?? []) as { id?: string; contact_id?: string }[]) {
    if (c.id && c.contact_id) {
      convToContact.set(c.id, c.contact_id);
      convIds.push(c.id);
    }
  }

  const earliestSendIso =
    recips
      .map((r) => (r.sent_at || r.created_at) as string)
      .filter(Boolean)
      .sort()[0] ?? new Date(0).toISOString();

  const inboundByContact = new Map<string, { ts: number; text: string }[]>();
  if (convIds.length > 0) {
    const msgsRes = await fetchByIdsInChunks(convIds, (chunk, from, to) =>
      db
        .from('messages')
        .select('conversation_id, content_text, content_type, created_at')
        .eq('sender_type', 'customer')
        .in('conversation_id', chunk)
        .gte('created_at', earliestSendIso)
        .order('created_at', { ascending: true })
        .range(from, to),
    );
    for (const m of (msgsRes.data ?? []) as {
      conversation_id?: string;
      content_text?: string | null;
      content_type?: string | null;
      created_at?: string;
    }[]) {
      const cid = m.conversation_id ? convToContact.get(m.conversation_id) : undefined;
      if (!cid || !m.created_at) continue;
      const text =
        (m.content_text || '').trim() ||
        (m.content_type && m.content_type !== 'text' ? `[${m.content_type}]` : '');
      if (!text) continue;
      const list = inboundByContact.get(cid) ?? [];
      list.push({ ts: new Date(m.created_at).getTime(), text });
      inboundByContact.set(cid, list);
    }
  }

  const ch = (channelRes?.data as {
    id?: string;
    label?: string | null;
    bm_name?: string | null;
    display_phone?: string | null;
  } | null) ?? null;

  let delivered = 0;
  let failed = 0;
  let lastError: string | null = null;

  // Send in controlled concurrency batches of 12 to respect timeouts and avoid flooding
  const CONCURRENCY = 12;
  for (let i = 0; i < recips.length; i += CONCURRENCY) {
    const slice = recips.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      slice.map((r) => {
        const cid = (r.contact_id || r.contact?.id) as string | null;
        const refMs = new Date(r.sent_at || r.created_at).getTime();
        const reply = cid
          ? (inboundByContact.get(cid) ?? []).find((m) => m.ts >= refMs)
          : undefined;
        const status = String(r.status || 'pending');
        const clickCount = Number(r.click_count || 0);
        const hasClicked = Boolean(r.clicked_at) || clickCount > 0;

        const data: BroadcastAnalyticalWebhookData = {
          recipient_id: r.id as string,
          broadcast_id: broadcast.id as string,
          batch_name: (broadcast.name as string) || 'Disparo',
          template_name: (broadcast.template_name as string) || '',
          template_language: (broadcast.template_language as string) || 'pt_BR',
          whatsapp_channel: {
            config_id: ch?.id ?? (broadcast.whatsapp_config_id as string | null) ?? null,
            label: ch?.label ?? null,
            bm_name: ch?.bm_name ?? null,
            display_phone: ch?.display_phone ?? null,
          },
          contact: {
            id: cid,
            name: (r.contact?.name as string) || 'Contato',
            phone: (r.contact?.phone as string) || '',
            cpf_cnpj: cid ? cpfByContact.get(cid) ?? null : null,
          },
          whatsapp_message_id: (r.whatsapp_message_id as string | null) ?? null,
          delivery_status: status,
          delivery_status_label: STATUS_LABELS[status] ?? status,
          sent_at: (r.sent_at as string | null) ?? null,
          delivered_at: (r.delivered_at as string | null) ?? null,
          read_at: (r.read_at as string | null) ?? null,
          url_clicked: hasClicked,
          clicked_at: (r.clicked_at as string | null) ?? null,
          click_count: clickCount,
          replied_at: (r.replied_at as string | null) ?? null,
          first_reply_text: reply?.text ?? null,
          error_detail: (r.error_message as string | null) ?? null,
        };

        return deliverToSpecificEndpoint(
          db,
          endpoint,
          accountId,
          'broadcast.analytical_snapshot',
          data,
          { recordMetrics: true },
        );
      }),
    );

    for (const res of results) {
      if (res.ok) delivered++;
      else {
        failed++;
        if (res.error) lastError = res.error;
      }
    }
  }

  return { total: recips.length, delivered, failed, lastError };
}
