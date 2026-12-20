'use client';

import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { format, subDays, startOfDay } from 'date-fns';
import { createClient } from '@/lib/supabase/client';
import { Broadcast } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  SortableHeader,
  toggleSortState,
  type SortDirection,
  type SortState,
} from '@/components/ui/sortable-header';
import { MiniCalendarPicker } from '@/components/dashboard/mini-calendar-picker';
import { localDayKey, parseLocalYmd } from '@/lib/dashboard/date-utils';
import {
  Radio,
  Plus,
  Search,
  Calendar as CalendarIcon,
  ChevronDown,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  Send,
  Users,
  CheckCheck,
  Eye,
  Phone,
  ChevronRight,
  ChevronLeft,
  X,
  Filter,
} from 'lucide-react';
import { useCan } from '@/hooks/use-can';
import { GatedButton } from '@/components/ui/gated-button';
import { WhatsAppNumberHealthBar } from '@/components/dashboard/whatsapp-number-health-bar';
import { getBroadcastStatus } from '@/lib/broadcast-status';
import {
  formatChannelName,
  type WhatsAppChannelSummary,
} from '@/lib/whatsapp/resolve-config';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/**
 * Poll cadence while any broadcast is sending. Kept modest so we don't
 * beat on Supabase — the aggregate trigger in migration 003 keeps
 * counts consistent; we just need to surface the freshest snapshot.
 */
const POLL_INTERVAL_MS = 12_000;
const PAGE_SIZE = 25;

type BroadcastSortKey =
  | 'created_at'
  | 'name'
  | 'template_name'
  | 'total_recipients'
  | 'delivery_rate'
  | 'read_rate'
  | 'status';

function formatNumberPtBr(n: number): string {
  return (n || 0).toLocaleString('pt-BR');
}

function formatDatePtBr(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '—', time: '' };
  return {
    date: d.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }),
    time: d.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

function percent(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return Math.round((numerator / denominator) * 100);
}

function RateCell({
  value,
  total,
  color,
}: {
  value: number;
  total: number;
  color: string;
}) {
  const pct = Math.min(100, percent(value, total));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="w-9 text-right text-xs font-medium tabular-nums text-foreground">
          {pct}%
        </span>
        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
          <div
            className={cn('h-1.5 rounded-full transition-all', color)}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
      <span className="pl-11 text-[10px] tabular-nums text-muted-foreground">
        {formatNumberPtBr(value)}
      </span>
    </div>
  );
}

export default function BroadcastsPage() {
  const router = useRouter();
  const t = useTranslations('Broadcasts.page');
  const tStatus = useTranslations('Broadcasts.status');
  const canCreate = useCan('send-messages');

  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [channels, setChannels] = useState<WhatsAppChannelSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Standard project date picker state — starts on Today (same as Dashboard & Reports)
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [dateRange, setDateRange] = useState<{
    startDate: string | null;
    endDate: string | null;
    label: string;
  }>(() => {
    const todayYmd = localDayKey(new Date());
    return {
      startDate: todayYmd,
      endDate: todayYmd,
      label: 'Hoje',
    };
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [sort, setSort] = useState<SortState<BroadcastSortKey>>({
    key: 'created_at',
    direction: 'desc',
  });
  const [page, setPage] = useState(1);

  // Used to kick off polling only while something is actively sending.
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fetchInFlight = useRef(false);

  const fetchBroadcasts = useCallback(
    async (silent = false) => {
      if (fetchInFlight.current) return;
      fetchInFlight.current = true;
      if (!silent) setRefreshing(true);
      try {
        const supabase = createClient();
        const { data, error: fetchError } = await supabase
          .from('broadcasts')
          .select(
            'id, account_id, user_id, name, template_name, template_language, status, total_recipients, sent_count, delivered_count, read_count, replied_count, failed_count, scheduled_at, created_at, updated_at, whatsapp_config_id, webhook_endpoint_id',
          )
          .order('created_at', { ascending: false })
          .limit(500);

        if (fetchError) throw fetchError;
        setBroadcasts((data ?? []) as unknown as Broadcast[]);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('errorLoad'));
      } finally {
        fetchInFlight.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void fetchBroadcasts(true);
    fetch('/api/whatsapp/config?list=true', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.channels)) {
          setChannels(data.channels as WhatsAppChannelSummary[]);
        }
      })
      .catch(() => {});
  }, [fetchBroadcasts]);

  const anySending = useMemo(
    () => broadcasts.some((b) => b.status === 'sending'),
    [broadcasts],
  );

  useEffect(() => {
    function startPolling() {
      if (pollTimer.current) return;
      pollTimer.current = setInterval(() => void fetchBroadcasts(true), POLL_INTERVAL_MS);
    }
    function stopPolling() {
      if (!pollTimer.current) return;
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }

    function handleVisibilityChange() {
      if (!anySending) return;
      if (document.visibilityState === 'hidden') {
        stopPolling();
      } else {
        void fetchBroadcasts(true);
        startPolling();
      }
    }

    if (anySending && document.visibilityState === 'visible') {
      startPolling();
    } else {
      stopPolling();
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [anySending, fetchBroadcasts]);

  const channelMap = useMemo(() => {
    const map = new Map<string, WhatsAppChannelSummary>();
    for (const ch of channels) {
      map.set(ch.id, ch);
    }
    return map;
  }, [channels]);

  const applyQuickRange = (days: 'today' | number | 'all') => {
    setPage(1);
    if (days === 'all') {
      setDateRange({
        startDate: null,
        endDate: null,
        label: 'Todo o período',
      });
      return;
    }
    const today = startOfDay(new Date());
    if (days === 'today') {
      const todayStr = format(today, 'yyyy-MM-dd');
      setDateRange({
        startDate: todayStr,
        endDate: todayStr,
        label: 'Hoje',
      });
      return;
    }
    const start = subDays(today, days - 1);
    setDateRange({
      startDate: format(start, 'yyyy-MM-dd'),
      endDate: format(today, 'yyyy-MM-dd'),
      label: `Últimos ${days} dias`,
    });
  };

  const handleSort = (key: BroadcastSortKey, defaultDirection: SortDirection = 'desc') => {
    setSort((prev) => toggleSortState(prev, key, defaultDirection));
    setPage(1);
  };

  const toggleDateOrderQuick = () => {
    setSort((prev) => ({
      key: 'created_at',
      direction: prev.key === 'created_at' && prev.direction === 'desc' ? 'asc' : 'desc',
    }));
    setPage(1);
  };

  const clearAllFilters = () => {
    setDateRange({ startDate: null, endDate: null, label: 'Todo o período' });
    setSearchQuery('');
    setStatusFilter('all');
    setChannelFilter('all');
    setPage(1);
  };

  const hasActiveFilters =
    dateRange.startDate !== null ||
    dateRange.endDate !== null ||
    searchQuery.trim().length > 0 ||
    statusFilter !== 'all' ||
    channelFilter !== 'all';

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const startMs = dateRange.startDate
      ? new Date(`${dateRange.startDate}T00:00:00`).getTime()
      : null;
    const endMs = dateRange.endDate
      ? new Date(`${dateRange.endDate}T23:59:59.999`).getTime()
      : null;

    const filtered = broadcasts.filter((b) => {
      if (startMs !== null || endMs !== null) {
        const createdMs = new Date(b.created_at).getTime();
        if (startMs !== null && createdMs < startMs) return false;
        if (endMs !== null && createdMs > endMs) return false;
      }

      if (statusFilter !== 'all' && b.status !== statusFilter) return false;

      if (channelFilter !== 'all') {
        if ((b.whatsapp_config_id ?? '') !== channelFilter) return false;
      }

      if (q) {
        const nameMatch = (b.name || '').toLowerCase().includes(q);
        const tplMatch = (b.template_name || '').toLowerCase().includes(q);
        if (!nameMatch && !tplMatch) return false;
      }

      return true;
    });

    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sort.key) {
        case 'created_at':
          return (
            (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir
          );
        case 'name':
          return (a.name || '').localeCompare(b.name || '', 'pt-BR') * dir;
        case 'template_name':
          return (a.template_name || '').localeCompare(b.template_name || '', 'pt-BR') * dir;
        case 'total_recipients':
          return ((a.total_recipients || 0) - (b.total_recipients || 0)) * dir;
        case 'delivery_rate': {
          const ra = a.total_recipients ? a.delivered_count / a.total_recipients : 0;
          const rb = b.total_recipients ? b.delivered_count / b.total_recipients : 0;
          return (ra - rb) * dir;
        }
        case 'read_rate': {
          const ra = a.total_recipients ? a.read_count / a.total_recipients : 0;
          const rb = b.total_recipients ? b.read_count / b.total_recipients : 0;
          return (ra - rb) * dir;
        }
        case 'status':
          return (a.status || '').localeCompare(b.status || '', 'pt-BR') * dir;
        default:
          return 0;
      }
    });
  }, [broadcasts, dateRange.startDate, dateRange.endDate, statusFilter, channelFilter, searchQuery, sort]);

  // KPIs computed for the active filtered slice
  const kpis = useMemo(() => {
    let totalRecipients = 0;
    let totalSent = 0;
    let totalDelivered = 0;
    let totalRead = 0;
    let totalFailed = 0;
    let sendingCount = 0;
    let completedCount = 0;

    for (const b of filteredAndSorted) {
      totalRecipients += b.total_recipients || 0;
      totalSent += b.sent_count || 0;
      totalDelivered += b.delivered_count || 0;
      totalRead += b.read_count || 0;
      totalFailed += b.failed_count || 0;
      if (b.status === 'sending') sendingCount += 1;
      if (b.status === 'sent') completedCount += 1;
    }

    return {
      totalCampaigns: filteredAndSorted.length,
      sendingCount,
      completedCount,
      totalRecipients,
      totalSent,
      totalDelivered,
      totalRead,
      totalFailed,
      deliveryRate: percent(totalDelivered, totalRecipients),
      readRate: percent(totalRead, totalRecipients),
    };
  }, [filteredAndSorted]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageRows = filteredAndSorted.slice(pageStart, pageStart + PAGE_SIZE);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="h-7 w-44 animate-pulse rounded-lg bg-muted" />
            <div className="h-4 w-72 animate-pulse rounded-md bg-muted/70" />
          </div>
          <div className="h-9 w-36 animate-pulse rounded-lg bg-muted" />
        </div>
        <div className="h-14 animate-pulse rounded-xl border border-border bg-card/60" />
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-border bg-card/60"
            />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-xl border border-border bg-card/60" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card">
        <p className="text-sm text-rose-400">{error}</p>
        <Button
          variant="outline"
          onClick={() => void fetchBroadcasts(false)}
          className="cursor-pointer"
        >
          {t('retry')}
        </Button>
      </div>
    );
  }

  const isDateAsc = sort.key === 'created_at' && sort.direction === 'asc';
  const isTodaySelected = dateRange.label === 'Hoje';

  return (
    <div className="space-y-5">
      {/* Top indeterminate progress bar while any broadcast is mid-send */}
      {anySending && (
        <div
          role="progressbar"
          aria-label="Disparo em andamento"
          className="broadcast-indeterminate fixed inset-x-0 top-0 z-40 h-0.5 overflow-hidden bg-muted"
        >
          <div className="broadcast-indeterminate-bar h-0.5 bg-primary" />
          <style jsx>{`
            .broadcast-indeterminate-bar {
              width: 33%;
              transform: translateX(-100%);
              animation: broadcast-slide 1.6s cubic-bezier(0.4, 0, 0.2, 1)
                infinite;
            }
            @keyframes broadcast-slide {
              0% {
                transform: translateX(-100%);
              }
              100% {
                transform: translateX(400%);
              }
            }
          `}</style>
        </div>
      )}

      {/* ================= HEADER ================= */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {t('title')}
            </h1>
            <span className="inline-flex items-center rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {formatNumberPtBr(filteredAndSorted.length)}
              {filteredAndSorted.length !== broadcasts.length &&
                ` / ${formatNumberPtBr(broadcasts.length)}`}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <GatedButton
          canAct={canCreate}
          gateReason="criar disparos"
          onClick={() => router.push('/broadcasts/new')}
          className="h-9 bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          {t('newBroadcast')}
        </GatedButton>
      </div>

      {/* Live Meta Dispatch Limit, 24h Remaining Quota & Number Health */}
      <WhatsAppNumberHealthBar
        configId={channelFilter !== 'all' ? channelFilter : undefined}
      />

      {/* ================= STANDARD PROJECT FILTER BAR (Matches Dashboard & Reports) ================= */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-xs xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {/* Standard MiniCalendarPicker Popover */}
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
            <PopoverTrigger className="inline-flex h-8 items-center gap-2 rounded-md border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-muted cursor-pointer">
              <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-foreground">{dateRange.label}</span>
              <ChevronDown className="h-3 w-3 opacity-50" />
            </PopoverTrigger>
            <PopoverContent
              className="w-auto border border-border bg-card p-3 shadow-xl"
              align="start"
            >
              <MiniCalendarPicker
                initialStart={dateRange.startDate ? parseLocalYmd(dateRange.startDate) : null}
                initialEnd={dateRange.endDate ? parseLocalYmd(dateRange.endDate) : null}
                onApply={(start, end, label) => {
                  setDateRange({
                    startDate: format(start, 'yyyy-MM-dd'),
                    endDate: format(end, 'yyyy-MM-dd'),
                    label,
                  });
                  setPage(1);
                  setCalendarOpen(false);
                }}
                onCancel={() => setCalendarOpen(false)}
              />
              <div className="mt-2 border-t border-border/60 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    applyQuickRange('all');
                    setCalendarOpen(false);
                  }}
                  className="w-full rounded-md px-2 py-1.5 text-center text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  Ver todo o período ({formatNumberPtBr(broadcasts.length)} disparos)
                </button>
              </div>
            </PopoverContent>
          </Popover>

          {/* Search */}
          <div className="relative min-w-[210px] flex-1 sm:max-w-[280px]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar campanha ou modelo..."
              className="h-8 bg-background pl-8 pr-7 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Limpar busca"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Multi-BM / Channel filter */}
          {channels.length > 1 && (
            <div className="relative">
              <select
                aria-label="Filtrar por linha WhatsApp / BM"
                value={channelFilter}
                onChange={(e) => {
                  setChannelFilter(e.target.value);
                  setPage(1);
                }}
                className="h-8 appearance-none rounded-md border border-border bg-background py-1 pr-7 pl-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted cursor-pointer"
              >
                <option value="all">Todas as linhas ({channels.length})</option>
                {channels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {formatChannelName(ch)}
                    {ch.bm_name ? ` · ${ch.bm_name}` : ''}
                  </option>
                ))}
              </select>
              <Phone className="pointer-events-none absolute top-2.5 right-2 h-3.5 w-3.5 text-muted-foreground" />
            </div>
          )}

          {/* Status filter */}
          <div className="relative">
            <select
              aria-label="Filtrar por status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="h-8 appearance-none rounded-md border border-border bg-background py-1 pr-7 pl-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted cursor-pointer"
            >
              <option value="all">Todos os status</option>
              <option value="sending">Enviando</option>
              <option value="sent">Enviado</option>
              <option value="scheduled">Agendado</option>
              <option value="failed">Falhou</option>
              <option value="draft">Rascunho</option>
            </select>
            <Filter className="pointer-events-none absolute top-2.5 right-2 h-3.5 w-3.5 text-muted-foreground" />
          </div>

          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearAllFilters}
              className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              Limpar
            </Button>
          )}
        </div>

        {/* Right Controls: Quick Ascending/Descending Toggle + Refresh (same pattern as DashboardFiltersBar) */}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 xl:justify-end xl:border-t-0 xl:pt-0">
          <button
            type="button"
            onClick={toggleDateOrderQuick}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted cursor-pointer"
            title="Alternar entre ordem crescente (mais antigos) e decrescente (mais recentes)"
          >
            {sort.key !== 'created_at' ? (
              <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" />
            ) : isDateAsc ? (
              <ArrowUp className="h-3.5 w-3.5 text-primary" />
            ) : (
              <ArrowDown className="h-3.5 w-3.5 text-primary" />
            )}
            <span>{isDateAsc ? 'Ordem crescente' : 'Mais recentes'}</span>
          </button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void fetchBroadcasts(false)}
            className="h-8 gap-1.5 text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            Atualizar
          </Button>
        </div>
      </div>

      {/* ================= EXECUTIVE KPI STRIP ================= */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card/80 p-4 transition-colors hover:border-primary/30">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Disparos no Período</span>
            <Send className="h-3.5 w-3.5 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {formatNumberPtBr(kpis.totalCampaigns)}
            </span>
            {kpis.sendingCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                {kpis.sendingCount} enviando
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
            {formatNumberPtBr(kpis.completedCount)} concluídos
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card/80 p-4 transition-colors hover:border-primary/30">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Destinatários</span>
            <Users className="h-3.5 w-3.5 text-primary" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {formatNumberPtBr(kpis.totalRecipients)}
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
            {formatNumberPtBr(kpis.totalDelivered)} entregues
            {kpis.totalFailed > 0 && (
              <span className="text-rose-400">
                {' '}
                · {formatNumberPtBr(kpis.totalFailed)} falhas
              </span>
            )}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card/80 p-4 transition-colors hover:border-primary/30">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Entrega Média</span>
            <CheckCheck className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {kpis.deliveryRate}%
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${Math.min(100, kpis.deliveryRate)}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card/80 p-4 transition-colors hover:border-primary/30">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Leitura Média</span>
            <Eye className="h-3.5 w-3.5 text-sky-500" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {kpis.readRate}%
            </span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {formatNumberPtBr(kpis.totalRead)} lidos
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-sky-500 transition-all"
              style={{ width: `${Math.min(100, kpis.readRate)}%` }}
            />
          </div>
        </div>
      </div>

      {/* ================= TABLE / EMPTY STATES ================= */}
      {broadcasts.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-border bg-card">
          <Radio className="mb-3 h-10 w-10 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">{t('noBroadcastsYet')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('createFirst')}</p>
          <GatedButton
            canAct={canCreate}
            gateReason="criar disparos"
            onClick={() => router.push('/broadcasts/new')}
            className="mt-4 bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {t('newBroadcast')}
          </GatedButton>
        </div>
      ) : filteredAndSorted.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/60 px-6 py-14 text-center">
          <CalendarIcon className="mb-3 h-9 w-9 text-muted-foreground/70" />
          <p className="text-sm font-semibold text-foreground">
            {isTodaySelected && !searchQuery && statusFilter === 'all'
              ? 'Nenhum disparo realizado hoje ainda'
              : 'Nenhum disparo encontrado para os filtros aplicados'}
          </p>
          <p className="mt-1 max-w-md text-xs text-muted-foreground">
            Você possui <strong>{formatNumberPtBr(broadcasts.length)}</strong> disparos no
            histórico. Selecione outro período no calendário ou use os atalhos abaixo.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyQuickRange('today')}
              className="h-8 text-xs cursor-pointer"
            >
              Hoje
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyQuickRange(7)}
              className="h-8 text-xs cursor-pointer"
            >
              Últimos 7 dias
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyQuickRange(30)}
              className="h-8 text-xs cursor-pointer"
            >
              Últimos 30 dias
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={clearAllFilters}
              className="h-8 text-xs cursor-pointer"
            >
              Todo o período ({formatNumberPtBr(broadcasts.length)})
            </Button>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border bg-muted/30 hover:bg-muted/30">
                  <SortableHeader
                    label={t('table.date')}
                    sortKey="created_at"
                    activeSort={sort}
                    onSort={handleSort}
                    defaultDirection="desc"
                    className="px-4 py-3 text-[11px] font-semibold tracking-wider"
                  />
                  <SortableHeader
                    label={t('table.name')}
                    sortKey="name"
                    activeSort={sort}
                    onSort={handleSort}
                    defaultDirection="asc"
                    className="px-4 py-3 text-[11px] font-semibold tracking-wider"
                  />
                  <SortableHeader
                    label={t('table.template')}
                    sortKey="template_name"
                    activeSort={sort}
                    onSort={handleSort}
                    defaultDirection="asc"
                    className="hidden px-4 py-3 text-[11px] font-semibold tracking-wider md:table-cell"
                  />
                  <SortableHeader
                    label={t('table.recipients')}
                    sortKey="total_recipients"
                    activeSort={sort}
                    onSort={handleSort}
                    defaultDirection="desc"
                    align="right"
                    className="hidden px-4 py-3 text-[11px] font-semibold tracking-wider sm:table-cell"
                  />
                  <SortableHeader
                    label={t('table.delivery')}
                    sortKey="delivery_rate"
                    activeSort={sort}
                    onSort={handleSort}
                    defaultDirection="desc"
                    className="hidden px-4 py-3 text-[11px] font-semibold tracking-wider lg:table-cell"
                  />
                  <SortableHeader
                    label={t('table.read')}
                    sortKey="read_rate"
                    activeSort={sort}
                    onSort={handleSort}
                    defaultDirection="desc"
                    className="hidden px-4 py-3 text-[11px] font-semibold tracking-wider lg:table-cell"
                  />
                  <SortableHeader
                    label={t('table.status')}
                    sortKey="status"
                    activeSort={sort}
                    onSort={handleSort}
                    defaultDirection="asc"
                    className="px-4 py-3 text-[11px] font-semibold tracking-wider"
                  />
                  <th className="w-8 px-2 py-3" aria-hidden="true" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((broadcast) => {
                  const status = getBroadcastStatus(broadcast.status);
                  const dt = formatDatePtBr(broadcast.created_at);
                  const ch = broadcast.whatsapp_config_id
                    ? channelMap.get(broadcast.whatsapp_config_id)
                    : null;

                  return (
                    <TableRow
                      key={broadcast.id}
                      className="group cursor-pointer border-border transition-colors hover:bg-muted/40"
                      onClick={() => router.push(`/broadcasts/${broadcast.id}`)}
                    >
                      <TableCell className="whitespace-nowrap px-4 py-3">
                        <div className="text-xs font-medium tabular-nums text-foreground">
                          {dt.date}
                        </div>
                        {dt.time && (
                          <div className="text-[10px] tabular-nums text-muted-foreground">
                            {dt.time}
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="px-4 py-3">
                        <div className="font-semibold text-foreground transition-colors group-hover:text-primary">
                          {broadcast.name}
                        </div>
                        {channels.length > 1 && ch && (
                          <div className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            <Phone className="h-2.5 w-2.5 text-primary/80" />
                            <span>{formatChannelName(ch)}</span>
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="hidden px-4 py-3 md:table-cell">
                        <span className="inline-flex max-w-[220px] truncate rounded-md border border-border/60 bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                          {broadcast.template_name}
                        </span>
                      </TableCell>

                      <TableCell className="hidden px-4 py-3 text-right font-medium tabular-nums text-foreground sm:table-cell">
                        {formatNumberPtBr(broadcast.total_recipients)}
                      </TableCell>

                      <TableCell className="hidden px-4 py-3 lg:table-cell">
                        <RateCell
                          value={broadcast.delivered_count}
                          total={broadcast.total_recipients}
                          color="bg-primary"
                        />
                      </TableCell>

                      <TableCell className="hidden px-4 py-3 lg:table-cell">
                        <RateCell
                          value={broadcast.read_count}
                          total={broadcast.total_recipients}
                          color="bg-sky-500"
                        />
                      </TableCell>

                      <TableCell className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${status.classes}`}
                        >
                          {status.pulse && (
                            <span className="relative flex h-1.5 w-1.5">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-yellow-400 opacity-75" />
                              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-yellow-400" />
                            </span>
                          )}
                          {tStatus(status.label)}
                        </span>
                      </TableCell>

                      <TableCell className="px-2 py-3 text-right text-muted-foreground/50 transition-colors group-hover:text-primary">
                        <ChevronRight className="h-4 w-4" />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Pagination Footer */}
          {filteredAndSorted.length > PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Mostrando{' '}
                <strong className="text-foreground">
                  {formatNumberPtBr(pageStart + 1)}–
                  {formatNumberPtBr(Math.min(pageStart + PAGE_SIZE, filteredAndSorted.length))}
                </strong>{' '}
                de{' '}
                <strong className="text-foreground">
                  {formatNumberPtBr(filteredAndSorted.length)}
                </strong>{' '}
                disparos
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-7 gap-1 px-2 text-xs cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Anterior
                </Button>
                <span className="px-2 font-medium tabular-nums text-foreground">
                  {safePage} / {totalPages}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 gap-1 px-2 text-xs cursor-pointer"
                >
                  Próxima
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
