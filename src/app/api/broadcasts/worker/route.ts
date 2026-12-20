import { NextResponse } from 'next/server'
import { isAuthorizedCron } from '@/lib/cron/auth'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { buildTrackingButtonParams } from '@/lib/whatsapp/template-send-builder'
import { dispatchBroadcastAnalyticalEvent } from '@/lib/webhooks/broadcast-analytics'
import { closeFinishedBroadcasts } from '@/lib/broadcasts/close-finished'
import { decrypt } from '@/lib/whatsapp/encryption'
import { resolveWhatsAppConfig } from '@/lib/whatsapp/resolve-config'
import { OPT_OUT_ERROR } from '@/lib/contacts/opt-out'
import {
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'

export const maxDuration = 60

/** Recipients taken per run. Sized to finish comfortably within the time budget. */
const BATCH = 120
const CONCURRENCY = 5
/** Stop starting new sends after 35s, leaving 25s margin before Vercel's 60s kill. */
const TIME_BUDGET_MS = 35_000
/** A claim older than 3 minutes is treated as abandoned and retaken quickly. */
const CLAIM_TTL_MS = 3 * 60_000

type Admin = ReturnType<typeof supabaseAdmin>

interface QueueRow {
  id: string
  broadcast_id: string
  template_params: string[] | null
  broadcasts: {
    account_id: string
    whatsapp_config_id?: string | null
    webhook_endpoint_id?: string | null
    template_name: string
    template_language: string
  }
  contacts: { phone: string; opted_out_at: string | null }
}

/**
 * GET /api/broadcasts/worker — drains the CSV broadcast queue.
 *
 * Triggered once a minute by an external pinger (cron-job.org) with
 * `Authorization: Bearer <CRON_SECRET>`. Each run claims up to BATCH
 * pending recipients, sends them with bounded concurrency, stops before
 * the time budget, and closes any broadcast whose queue is empty.
 * Overlapping runs can't double-send: a row is only taken if it is
 * unclaimed or its claim has expired.
 */
export async function GET(request: Request) {
  let authorized = isAuthorizedCron(request)
  if (!authorized) {
    try {
      const supabase = await createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (user) authorized = true
    } catch {
      authorized = false
    }
  }
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = Date.now()
  const admin = supabaseAdmin()

  // Piggyback on this every-minute ping: turn due conversation reminders
  // (migration 043) into bell notifications. Never blocks the queue.
  const { data: remindersFired, error: remindersError } = await admin.rpc(
    'fire_due_reminders',
  )
  if (remindersError) {
    console.error('[broadcast-worker] fire_due_reminders failed:', remindersError.message)
  }
  const reminders = typeof remindersFired === 'number' ? remindersFired : 0
  const nowIso = new Date().toISOString()
  const staleIso = new Date(Date.now() - CLAIM_TTL_MS).toISOString()

  const { data: candidates, error: selectError } = await admin
    .from('broadcast_recipients')
    .select(
      'id, broadcast_id, template_params, broadcasts!inner(account_id, whatsapp_config_id, webhook_endpoint_id, template_name, template_language, status), contacts!inner(phone, opted_out_at)',
    )
    .eq('status', 'pending')
    .eq('broadcasts.status', 'sending')
    .or(`claimed_at.is.null,claimed_at.lt.${staleIso}`)
    .order('created_at', { ascending: true })
    .limit(BATCH)
  if (selectError) {
    console.error('[broadcast-worker] queue read failed:', selectError)
    return NextResponse.json({ error: selectError.message }, { status: 500 })
  }
  if (!candidates || candidates.length === 0) {
    await closeFinishedBroadcasts(admin)
    return NextResponse.json({ claimed: 0, sent: 0, failed: 0, reminders })
  }

  const candidateIds = candidates.map((c) => c.id)
  const { data: claimed, error: claimError } = await admin
    .from('broadcast_recipients')
    .update({ claimed_at: nowIso })
    .in('id', candidateIds)
    .or(`claimed_at.is.null,claimed_at.lt.${staleIso}`)
    .select('id')
  if (claimError) {
    console.error('[broadcast-worker] claim failed:', claimError)
    return NextResponse.json({ error: claimError.message }, { status: 500 })
  }
  const claimedIds = new Set((claimed ?? []).map((r) => r.id))
  const rows = (candidates as unknown as QueueRow[]).filter((r) =>
    claimedIds.has(r.id),
  )

  const sendContext = new Map<
    string,
    { phoneNumberId: string; accessToken: string } | null
  >()
  const templateCache = new Map<string, unknown>()
  const allScopeWebhookCache = new Map<string, boolean>()

  const processed = new Set<string>()
  let sent = 0
  let failed = 0

  try {
    for (let i = 0; i < rows.length; i += CONCURRENCY) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) break
      const group = rows.slice(i, i + CONCURRENCY)
      const results = await Promise.all(
        group.map((row) =>
          sendOne(
            admin,
            row,
            sendContext,
            templateCache,
            allScopeWebhookCache,
          ).then((ok) => ({
            id: row.id,
            ok,
          })),
        ),
      )
      for (const r of results) {
        processed.add(r.id)
        if (r.ok) sent++
        else failed++
      }
    }
  } finally {
    // Always release claimed rows we never reached so the next run picks
    // them up immediately instead of waiting for CLAIM_TTL_MS.
    const unprocessed = rows.map((r) => r.id).filter((id) => !processed.has(id))
    if (unprocessed.length > 0) {
      await admin
        .from('broadcast_recipients')
        .update({ claimed_at: null })
        .in('id', unprocessed)
    }
  }

  const unprocessedCount = rows.length - processed.size
  await closeFinishedBroadcasts(admin)

  return NextResponse.json({
    claimed: rows.length,
    sent,
    failed,
    released: unprocessedCount,
    reminders,
  })
}

async function shouldDispatchAnalyticalWebhook(
  admin: Admin,
  accountId: string,
  webhookEndpointId: string | null | undefined,
  cache: Map<string, boolean>,
): Promise<boolean> {
  if (webhookEndpointId) return true
  if (cache.has(accountId)) return cache.get(accountId)!
  try {
    const { data, error } = await admin
      .from('webhook_endpoints')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .eq('broadcast_scope', 'all')
      .limit(1)
    const hasAll = !error && Array.isArray(data) && data.length > 0
    cache.set(accountId, hasAll)
    return hasAll
  } catch {
    cache.set(accountId, false)
    return false
  }
}

async function sendOne(
  admin: Admin,
  row: QueueRow,
  sendContext: Map<string, { phoneNumberId: string; accessToken: string } | null>,
  templateCache: Map<string, unknown>,
  allScopeWebhookCache: Map<string, boolean>,
): Promise<boolean> {
  const accountId = row.broadcasts.account_id

  // Opted out after the broadcast was queued — skip, never send.
  if (row.contacts.opted_out_at) {
    await markRecipient(admin, row.id, 'failed', null, OPT_OUT_ERROR)
    return false
  }

  const configId = row.broadcasts.whatsapp_config_id ?? null
  const ctxKey = `${accountId}|${configId ?? 'primary'}`

  if (!sendContext.has(ctxKey)) {
    const config = await resolveWhatsAppConfig(admin, {
      accountId,
      configId,
      columns: 'id, phone_number_id, access_token',
    })
    sendContext.set(
      ctxKey,
      config
        ? {
            phoneNumberId: config.phone_number_id,
            accessToken: decrypt(config.access_token),
          }
        : null,
    )
  }
  const ctx = sendContext.get(ctxKey)
  if (!ctx) {
    await markRecipient(admin, row.id, 'failed', null, 'WhatsApp not configured')
    return false
  }

  const templateKey = `${ctxKey}|${row.broadcasts.template_name}|${row.broadcasts.template_language}`
  if (!templateCache.has(templateKey)) {
    let tplQuery = admin
      .from('message_templates')
      .select('*')
      .eq('account_id', accountId)
      .eq('name', row.broadcasts.template_name)
      .eq('language', row.broadcasts.template_language)
    if (configId) tplQuery = tplQuery.eq('whatsapp_config_id', configId)
    const { data: scopedTpl } = await tplQuery.limit(1).maybeSingle()
    let template = scopedTpl
    if (!template && configId) {
      const { data: fallbackTpl } = await admin
        .from('message_templates')
        .select('*')
        .eq('account_id', accountId)
        .eq('name', row.broadcasts.template_name)
        .eq('language', row.broadcasts.template_language)
        .limit(1)
        .maybeSingle()
      template = fallbackTpl
    }
    templateCache.set(templateKey, template ?? null)
  }
  const template = templateCache.get(templateKey) as
    | Parameters<typeof sendTemplateMessage>[0]['template']
    | null

  const phone = row.contacts.phone.replace(/\D/g, '')
  let messageId: string | null = null
  let lastError = 'Unknown error'

  const buttonParams = buildTrackingButtonParams(template ?? undefined, row.id)

  for (const variant of phoneVariants(phone)) {
    try {
      const result = await sendTemplateMessage({
        phoneNumberId: ctx.phoneNumberId,
        accessToken: ctx.accessToken,
        to: variant,
        templateName: row.broadcasts.template_name,
        language: row.broadcasts.template_language,
        template: template ?? undefined,
        params: row.template_params ?? [],
        ...(buttonParams ? { messageParams: { buttonParams } } : {}),
      })
      messageId = result.messageId
      break
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Unknown error'
      if (!isRecipientNotAllowedError(lastError)) break
    }
  }

  const emitWebhook = await shouldDispatchAnalyticalWebhook(
    admin,
    accountId,
    row.broadcasts.webhook_endpoint_id,
    allScopeWebhookCache,
  )

  if (messageId) {
    await markRecipient(admin, row.id, 'sent', messageId, null)
    if (emitWebhook) {
      await dispatchBroadcastAnalyticalEvent(admin, {
        recipientId: row.id,
        event: 'broadcast.sent',
        statusOverride: 'sent',
        messageIdOverride: messageId,
      })
    }
    return true
  }
  await markRecipient(admin, row.id, 'failed', null, lastError)
  if (emitWebhook) {
    await dispatchBroadcastAnalyticalEvent(admin, {
      recipientId: row.id,
      event: 'broadcast.failed',
      statusOverride: 'failed',
      errorOverride: lastError,
    })
  }
  return false
}

async function markRecipient(
  admin: Admin,
  id: string,
  status: 'sent' | 'failed',
  whatsappMessageId: string | null,
  errorMessage: string | null,
) {
  await admin
    .from('broadcast_recipients')
    .update({
      status,
      claimed_at: null,
      sent_at: status === 'sent' ? new Date().toISOString() : null,
      whatsapp_message_id: whatsappMessageId,
      error_message: errorMessage,
    })
    .eq('id', id)
}
