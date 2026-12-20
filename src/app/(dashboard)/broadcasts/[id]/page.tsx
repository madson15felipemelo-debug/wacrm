'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { fetchAllRows } from '@/lib/supabase/fetch-all';
import { Broadcast, BroadcastRecipient, RecipientStatus } from '@/types';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ArrowLeft,
  Loader2,
  Users,
  Send,
  CheckCheck,
  Eye,
  AlertCircle,
  MessageCircle,
  Filter,
  Download,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Webhook,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import type { ApiWebhookEndpoint } from '@/lib/webhooks/endpoints';
import {
  getBroadcastStatus,
  getRecipientStatus,
} from '@/lib/broadcast-status';
import { useTranslations } from 'next-intl';

interface StatCardProps {
  label: string;
  value: number;
  total: number;
  icon: React.ReactNode;
  color: string;
}

function StatCard({ label, value, total, icon, color }: StatCardProps) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${color}`}>
          {icon}
        </div>
        <span className="text-xs text-muted-foreground">{pct}%</span>
      </div>
      <p className="mt-3 text-2xl font-bold text-foreground">{value.toLocaleString()}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

interface FunnelStep {
  label: string;
  value: number;
  color: string;
}

/**
 * Pure-CSS funnel chart: decreasing-width rounded bars.
 * Width is relative to the largest step (typically Sent) so we
 * always render a full bar at the top and proportional tails.
 */
function FunnelChart({ steps }: { steps: FunnelStep[] }) {
  const max = Math.max(...steps.map((s) => s.value), 1);
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <h3 className="mb-4 text-sm font-medium text-foreground">Funnel</h3>
      <div className="space-y-2">
        {steps.map((step) => {
          const pctOfMax = Math.max(5, Math.round((step.value / max) * 100));
          const pctOfSent =
            steps[0].value > 0
              ? Math.round((step.value / steps[0].value) * 100)
              : 0;
          return (
            <div key={step.label} className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-xs text-muted-foreground">
                {step.label}
              </span>
              <div className="relative h-7 flex-1 rounded-full bg-muted">
                <div
                  className={`h-7 rounded-full ${step.color} transition-[width] duration-500`}
                  style={{ width: `${pctOfMax}%` }}
                />
                <span className="absolute inset-0 flex items-center px-3 text-xs font-medium text-foreground">
                  {step.value.toLocaleString()}
                  <span className="ml-2 text-muted-foreground/80">
                    ({pctOfSent}%)
                  </span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const RECIPIENT_STATUSES: readonly RecipientStatus[] = [
  'pending',
  'sent',
  'delivered',
  'read',
  'replied',
  'failed',
];

/**
 * CSV export helper — RFC 4180 quoting. Quote every field so
 * commas/newlines/quotes round-trip cleanly.
 */
function toCsv(rows: string[][]): string {
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return rows.map((r) => r.map(escape).join(',')).join('\n');
}

function downloadBlob(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const RECIPIENTS_PAGE_SIZE = 50;
const LIVE_REFRESH_DELAY_MS = 12_000;

export default function BroadcastDetailPage() {
  const params = useParams();
  const router = useRouter();
  const t = useTranslations('Broadcasts.detail');
  const tStatus = useTranslations('Broadcasts.status');
  const broadcastId = params.id as string;

  const [broadcast, setBroadcast] = useState<Broadcast | null>(null);
  const [recipients, setRecipients] = useState<BroadcastRecipient[]>([]);
  const [recipientsTotal, setRecipientsTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingPage, setLoadingPage] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RecipientStatus | 'all'>(
    'all',
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [webhooks, setWebhooks] = useState<ApiWebhookEndpoint[]>([]);
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [pushingWebhook, setPushingWebhook] = useState(false);
  const pageRef = useRef(page);
  const statusFilterRef = useRef(statusFilter);
  pageRef.current = page;
  statusFilterRef.current = statusFilter;

  useEffect(() => {
    fetch('/api/account/webhooks', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.webhooks)) {
          setWebhooks(
            (data.webhooks as ApiWebhookEndpoint[]).filter((wh) => wh.is_active),
          );
        }
      })
      .catch(() => {});
  }, []);

  const fetchRecipientsPage = useCallback(
    async (targetPage: number, targetStatus: RecipientStatus | 'all', silent = false) => {
      if (!silent) setLoadingPage(true);
      try {
        const supabase = createClient();
        const from = targetPage * RECIPIENTS_PAGE_SIZE;
        const to = from + RECIPIENTS_PAGE_SIZE - 1;
        let query = supabase
          .from('broadcast_recipients')
          .select(
            'id, broadcast_id, contact_id, status, sent_at, delivered_at, read_at, replied_at, error_message, created_at, contact:contacts(id, name, phone)',
            { count: 'exact' },
          )
          .eq('broadcast_id', broadcastId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to);

        if (targetStatus !== 'all') {
          query = query.eq('status', targetStatus);
        }

        const { data: recs, count, error: recsError } = await query;
        if (recsError) throw new Error(recsError.message);
        setRecipients((recs ?? []) as unknown as BroadcastRecipient[]);
        setRecipientsTotal(count ?? 0);
      } finally {
        if (!silent) setLoadingPage(false);
      }
    },
    [broadcastId],
  );

  useEffect(() => {
    let cancelled = false;
    async function fetchInitial() {
      try {
        const supabase = createClient();
        const { data: bc, error: bcError } = await supabase
          .from('broadcasts')
          .select('*')
          .eq('id', broadcastId)
          .single();

        if (bcError) throw bcError;
        if (!cancelled) setBroadcast(bc);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('notFound'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void fetchInitial();
    return () => {
      cancelled = true;
    };
  }, [broadcastId, t]);

  useEffect(() => {
    void fetchRecipientsPage(page, statusFilter, false).catch(() => {});
  }, [page, statusFilter, fetchRecipientsPage]);

  // While a CSV broadcast is in 'sending' state, gently nudge the worker
  // SEQUENTIALLY (never overlapping!) and refresh only the 1-row header +
  // current 50-row page instead of pulling thousands of rows every 4.5s.
  useEffect(() => {
    if (!broadcast || broadcast.status !== 'sending') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      timer = setTimeout(() => {
        void tick();
      }, LIVE_REFRESH_DELAY_MS);
    };

    const tick = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        scheduleNext();
        return;
      }

      try {
        await fetch('/api/broadcasts/worker', { method: 'GET' });
      } catch {
        // Non-blocking
      }
      if (cancelled) return;

      try {
        const supabase = createClient();
        const [{ data: bc }] = await Promise.all([
          supabase.from('broadcasts').select('*').eq('id', broadcastId).single(),
          fetchRecipientsPage(pageRef.current, statusFilterRef.current, true),
        ]);
        if (!cancelled && bc) {
          setBroadcast(bc);
        }
      } catch {
        // Non-blocking
      }

      scheduleNext();
    };

    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [broadcast?.status, broadcastId, fetchRecipientsPage]);

  const totalPages = Math.max(1, Math.ceil(recipientsTotal / RECIPIENTS_PAGE_SIZE));

  async function handleExport() {
    if (!broadcast || exportingCsv) return;
    setExportingCsv(true);
    try {
      const supabase = createClient();
      const { data: allRecs, error: expErr } = await fetchAllRows<BroadcastRecipient>((from, to) => {
        let q = supabase
          .from('broadcast_recipients')
          .select(
            'id, status, sent_at, delivered_at, read_at, error_message, contact:contacts(name, phone)',
          )
          .eq('broadcast_id', broadcastId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to);
        if (statusFilter !== 'all') {
          q = q.eq('status', statusFilter);
        }
        return q as unknown as PromiseLike<{
          data: BroadcastRecipient[] | null;
          error: { message: string } | null;
        }>;
      });
      if (expErr) throw new Error(expErr.message);

      const header = [
        t('table.contact'),
        t('table.phone'),
        t('table.status'),
        t('table.sent'),
        t('table.delivered'),
        t('table.read'),
        t('table.error'),
      ];
      const rows = (allRecs ?? []).map((r) => [
        r.contact?.name ?? '',
        r.contact?.phone ?? '',
        r.status,
        r.sent_at ?? '',
        r.delivered_at ?? '',
        r.read_at ?? '',
        r.error_message ?? '',
      ]);
      const csv = toCsv([header, ...rows]);
      const safeName = broadcast.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
      downloadBlob(`broadcast-${safeName}-${broadcastId.slice(0, 8)}.csv`, csv);
    } catch {
      toast.error('Falha ao exportar CSV deste disparo.');
    } finally {
      setExportingCsv(false);
    }
  }

  async function handleWebhookChange(nextEndpointId: string | null) {
    if (!broadcast) return;
    setSavingWebhook(true);
    try {
      const res = await fetch(`/api/broadcasts/${encodeURIComponent(broadcast.id)}/webhook`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhook_endpoint_id: nextEndpointId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Falha ao vincular webhook.');
        return;
      }
      setBroadcast((prev) =>
        prev ? { ...prev, webhook_endpoint_id: nextEndpointId } : prev,
      );
      toast.success(
        nextEndpointId
          ? 'Webhook vinculado! Novos eventos deste disparo serão compartilhados.'
          : 'Webhook desvinculado deste disparo.',
      );
    } catch {
      toast.error('Erro ao atualizar vínculo do webhook.');
    } finally {
      setSavingWebhook(false);
    }
  }

  async function handlePushBatchToWebhook() {
    if (!broadcast?.webhook_endpoint_id) {
      toast.error('Selecione primeiro um webhook para este disparo.');
      return;
    }
    setPushingWebhook(true);
    try {
      const res = await fetch(`/api/broadcasts/${encodeURIComponent(broadcast.id)}/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhook_endpoint_id: broadcast.webhook_endpoint_id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Falha ao enviar lote para o webhook.');
        return;
      }
      if (data.failed > 0) {
        toast.warning(
          `Lote processado: ${data.delivered}/${data.total} enviados (${data.failed} falharam${data.lastError ? `: ${data.lastError}` : ''}).`,
        );
      } else {
        toast.success(
          `Lote enviado com sucesso! ${data.delivered}/${data.total} registros analíticos entregues ao webhook.`,
        );
      }
    } catch {
      toast.error('Erro de rede ao enviar lote para o webhook.');
    } finally {
      setPushingWebhook(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    const supabase = createClient();
    // broadcast_recipients cascades on broadcasts.id (migration 001), so a
    // single delete is sufficient — the aggregate trigger in migration 003
    // is defined on broadcast_recipients but fires only on its own row
    // changes, not on a cascaded drop of the parent row.
    const { error: delErr } = await supabase
      .from('broadcasts')
      .delete()
      .eq('id', broadcastId);
    setDeleting(false);
    if (delErr) {
      toast.error(t('toastFailedDelete', { error: delErr.message }));
      return;
    }
    toast.success(t('toastDeleted'));
    router.push('/broadcasts');
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (error || !broadcast) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-red-400">{error ?? t('notFound')}</p>
        <Button variant="outline" onClick={() => router.push('/broadcasts')}>
          {t('backToBroadcasts')}
        </Button>
      </div>
    );
  }

  const status = getBroadcastStatus(broadcast.status);

  const funnelSteps: FunnelStep[] = [
    { label: t('stats.sent'), value: broadcast.sent_count, color: 'bg-primary' },
    { label: t('stats.delivered'), value: broadcast.delivered_count, color: 'bg-teal-500' },
    { label: t('stats.read'), value: broadcast.read_count, color: 'bg-blue-500' },
    { label: t('stats.replied'), value: broadcast.replied_count, color: 'bg-indigo-500' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push('/broadcasts')}
            className="border-border"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-foreground">{broadcast.name}</h1>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${status.classes}`}
              >
                {tStatus(status.label)}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-3 text-sm text-muted-foreground">
              <span>{t('template', { name: broadcast.template_name })}</span>
              <span>-</span>
              <span>
                {t('createdAt', { date: new Date(broadcast.created_at).toLocaleDateString() })}
              </span>
            </div>
          </div>
        </div>

        {/* Delete — inline-confirm pattern matches the pipeline-settings
            "Delete Pipeline" flow. Mid-send broadcasts can't be deleted
            because orphaning in-flight Meta messages would leave the
            funnel inconsistent. */}
        {confirmDelete ? (
          <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-sm">
            <span className="text-red-300">{t('deletePrompt')}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmDelete(false)}
              disabled={deleting}
              className="h-7 border-border bg-transparent text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              size="sm"
              onClick={handleDelete}
              disabled={deleting}
              className="h-7 bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {deleting ? t('deleting') : t('confirm')}
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={broadcast.status === 'sending'}
            onClick={() => setConfirmDelete(true)}
            title={
              broadcast.status === 'sending'
                ? t('cannotDeleteSending')
                : t('deleteHover')
            }
            className="border-red-500/30 bg-transparent text-red-400 hover:bg-red-500/10 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t('delete')}
          </Button>
        )}
      </div>

      {/* Per-broadcast selective Webhook control + On-demand Batch Push */}
      {webhooks.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Webhook className="h-4 w-4 text-primary" />
              <span>Webhook Analítico deste Disparo:</span>
            </div>
            <select
              aria-label="Webhook vinculado a este disparo"
              value={broadcast.webhook_endpoint_id ?? ''}
              disabled={savingWebhook || pushingWebhook}
              onChange={(e) => void handleWebhookChange(e.target.value || null)}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
            >
              <option value="">Não compartilhado (isolado)</option>
              {webhooks.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.name || wh.url}
                </option>
              ))}
            </select>
            {broadcast.webhook_endpoint_id && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
                <ShieldCheck className="h-3 w-3" />
                Tempo real ativo apenas nesta campanha
              </span>
            )}
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!broadcast.webhook_endpoint_id || pushingWebhook || savingWebhook}
            onClick={() => void handlePushBatchToWebhook()}
            className="h-8 gap-1.5 text-xs cursor-pointer"
            title="Enviar ou reenviar todos os registros analíticos deste disparo para o webhook selecionado"
          >
            {pushingWebhook ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5 text-primary" />
            )}
            {pushingWebhook ? 'Enviando lote...' : 'Enviar Lote para Webhook'}
          </Button>
        </div>
      )}

      {/* Stats — 6 cards: Total / Sent / Delivered / Read / Replied / Failed */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard
          label={t('stats.totalRecipients')}
          value={broadcast.total_recipients}
          total={broadcast.total_recipients}
          icon={<Users className="h-4 w-4" />}
          color="bg-muted text-muted-foreground"
        />
        <StatCard
          label={t('stats.sent')}
          value={broadcast.sent_count}
          total={broadcast.total_recipients}
          icon={<Send className="h-4 w-4" />}
          color="bg-primary/10 text-primary"
        />
        <StatCard
          label={t('stats.delivered')}
          value={broadcast.delivered_count}
          total={broadcast.total_recipients}
          icon={<CheckCheck className="h-4 w-4" />}
          color="bg-teal-500/10 text-teal-400"
        />
        <StatCard
          label={t('stats.read')}
          value={broadcast.read_count}
          total={broadcast.total_recipients}
          icon={<Eye className="h-4 w-4" />}
          color="bg-blue-500/10 text-blue-400"
        />
        <StatCard
          label={t('stats.replied')}
          value={broadcast.replied_count}
          total={broadcast.total_recipients}
          icon={<MessageCircle className="h-4 w-4" />}
          color="bg-indigo-500/10 text-indigo-400"
        />
        <StatCard
          label={t('stats.failed')}
          value={broadcast.failed_count}
          total={broadcast.total_recipients}
          icon={<AlertCircle className="h-4 w-4" />}
          color="bg-red-500/10 text-red-400"
        />
      </div>

      <FunnelChart steps={funnelSteps} />

      {/* Recipients Table */}
      <div className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="text-sm font-medium text-foreground">
            {statusFilter !== 'all'
              ? t('recipientsHeader', { filtered: recipientsTotal, total: broadcast.total_recipients })
              : t('recipientsHeaderAll', { total: recipientsTotal || broadcast.total_recipients })}
          </h2>
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-border text-muted-foreground hover:bg-muted"
                  />
                }
              >
                <Filter className="h-3.5 w-3.5" />
                {statusFilter === 'all'
                  ? t('allStatuses')
                  : tStatus(getRecipientStatus(statusFilter).label)}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="border-border bg-popover">
                <DropdownMenuItem
                  onClick={() => {
                    setStatusFilter('all');
                    setPage(0);
                  }}
                  className={
                    statusFilter === 'all' ? 'text-primary' : 'text-popover-foreground'
                  }
                >
                  {t('allStatuses')}
                </DropdownMenuItem>
                {RECIPIENT_STATUSES.map((s) => (
                  <DropdownMenuItem
                    key={s}
                    onClick={() => {
                      setStatusFilter(s);
                      setPage(0);
                    }}
                    className={
                      statusFilter === s
                        ? 'text-primary'
                        : 'text-popover-foreground'
                    }
                  >
                    {tStatus(getRecipientStatus(s).label)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleExport()}
              disabled={recipientsTotal === 0 || exportingCsv}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {exportingCsv ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {exportingCsv ? 'Exportando...' : t('exportCsv')}
            </Button>
          </div>
        </div>

        {loadingPage ? (
          <div className="flex h-32 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : recipients.length === 0 ? (
          <div className="flex h-32 items-center justify-center">
            <p className="text-sm text-muted-foreground">
              {broadcast.total_recipients === 0
                ? t('noRecipients')
                : t('noRecipientsFilter')}
            </p>
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-muted-foreground">{t('table.contact')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.phone')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.status')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.sent')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.delivered')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.read')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.error')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recipients.map((recipient) => {
                  const rStatus = getRecipientStatus(recipient.status);
                  return (
                    <TableRow key={recipient.id} className="border-border">
                      <TableCell className="font-medium text-foreground">
                        {recipient.contact
                          ? recipient.contact.name || t('table.noName')
                          : t('table.deletedContact')}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.contact?.phone ?? '-'}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${rStatus.classes}`}
                        >
                          {tStatus(rStatus.label)}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.sent_at
                          ? new Date(recipient.sent_at).toLocaleString()
                          : '-'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.delivered_at
                          ? new Date(recipient.delivered_at).toLocaleString()
                          : '-'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.read_at
                          ? new Date(recipient.read_at).toLocaleString()
                          : '-'}
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-red-400">
                        {recipient.error_message ?? '-'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
              <span>
                Exibindo {(page * RECIPIENTS_PAGE_SIZE + 1).toLocaleString('pt-BR')}–
                {Math.min((page + 1) * RECIPIENTS_PAGE_SIZE, recipientsTotal).toLocaleString('pt-BR')}{' '}
                de {recipientsTotal.toLocaleString('pt-BR')}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="icon-sm"
                  disabled={page === 0 || loadingPage}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="border-border text-muted-foreground hover:bg-muted"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="px-2 tabular-nums">
                  Página {page + 1} de {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="icon-sm"
                  disabled={page >= totalPages - 1 || loadingPage}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="border-border text-muted-foreground hover:bg-muted"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          </>
        )}
      </div>
    </div>
  );
}
