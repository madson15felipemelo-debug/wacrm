"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { differenceInCalendarDays, format } from "date-fns"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import {
  exportExecutiveReportToCsv,
  generateExecutiveReport,
  type ExecutiveReportData,
} from "@/lib/reports/executive-reports"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { MiniCalendarPicker } from "@/components/dashboard/mini-calendar-picker"
import {
  SortableHeader,
  toggleSortState,
  type SortDirection,
  type SortState,
} from "@/components/ui/sortable-header"
import {
  AlertCircle,
  Bot,
  Briefcase,
  Calendar as CalendarIcon,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  GitMerge,
  MessagesSquare,
  Play,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from "lucide-react"

const BADGE_TONE_CLASSES: Record<string, string> = {
  success:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  primary:
    "border-primary/30 bg-primary/10 text-primary",
  info:
    "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger:
    "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  neutral:
    "border-border bg-muted/60 text-muted-foreground",
}

// Module-level session cache so switching between Analytical <-> Executive reopens in 0 ms
const executiveSessionCache = new Map<
  string,
  { data: ExecutiveReportData; updatedAt: string }
>()

function formatYmdBr(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd
  const [y, m, d] = ymd.split("-")
  return `${d}/${m}/${y}`
}

function formatInt(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0"
  return Math.round(value).toLocaleString("pt-BR")
}

function formatPct(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0%"
  return `${value.toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })}%`
}

function getDateSpanDays(startYmd: string, endYmd: string): number {
  const s = new Date(`${startYmd}T12:00:00`)
  const e = new Date(`${endYmd}T12:00:00`)
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 1
  return Math.max(1, differenceInCalendarDays(e, s) + 1)
}

function adaptFunnelLabel(label: string, isSales: boolean): string {
  if (!isSales) return label
  return label
    .replace(/Visualizados pelo Devedor/gi, "Visualizados pelo Lead")
    .replace(/Devedores que Responderam/gi, "Leads que Responderam")
    .replace(/Acordo \/ Promessa/gi, "Venda / Agendamento")
    .replace(/Operador Humano/gi, "Consultor Humano")
}

function parseDurationSecOrNull(label: string): number | null {
  const s = label.trim()
  if (!s || s === "—") return null
  let total = 0
  let matched = false
  const d = s.match(/(\d+)d/)
  const h = s.match(/(\d+)h/)
  const m = s.match(/(\d+)m/)
  const sec = s.match(/(\d+)s/)
  if (d) { total += Number(d[1]) * 86400; matched = true }
  if (h) { total += Number(h[1]) * 3600; matched = true }
  if (m) { total += Number(m[1]) * 60; matched = true }
  if (sec) { total += Number(sec[1]); matched = true }
  return matched ? total : null
}

function compareNullableNum(a: number | null, b: number | null, dir: number): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return (a - b) * dir
}

type DailySortKey =
  | "dateKey"
  | "broadcastSent"
  | "inboundReplies"
  | "activeConversations"
  | "retainedAutoCount"
  | "humanAttendedCount"
  | "avgWaitTmeSec"
  | "avgOperatorTmrSec"
  | "closedCount"
  | "positiveOutcomesCount"

type CampaignSortKey =
  | "campaignName"
  | "clientOrCreditor"
  | "operatorsCount"
  | "cpfsTriaged"
  | "totalConversations"
  | "autoRetainedPercent"
  | "avgTmeLabel"
  | "avgTmrLabel"
  | "promisesCount"
  | "agreementsCount"
  | "positiveConversionPercent"

type TabulationSortKey =
  | "tabulation"
  | "count"
  | "sharePercent"
  | "closedByOperator"
  | "closedByAuto"

interface ExecutiveReportsViewProps {
  startDate: string
  endDate: string
  dateLabel: string
  onDateChange: (start: string, end: string, label: string) => void
  campaignId: string
  onCampaignChange: (id: string) => void
  campaigns: { id: string; name: string }[]
  mode?: "collection" | "sales"
}

export function ExecutiveReportsView({
  startDate,
  endDate,
  dateLabel,
  onDateChange,
  campaignId,
  onCampaignChange,
  campaigns,
  mode = "collection",
}: ExecutiveReportsViewProps) {
  const isSales = mode === "sales"
  const [calendarOpen, setCalendarOpen] = useState(false)

  const initialKey = `${startDate}|${endDate}|${campaignId}`
  const initialCached = executiveSessionCache.get(initialKey)

  const [data, setData] = useState<ExecutiveReportData | null>(
    initialCached?.data ?? null
  )
  const [loading, setLoading] = useState(!initialCached)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState(initialCached?.updatedAt ?? "")
  const [appliedKey, setAppliedKey] = useState<string | null>(
    initialCached ? initialKey : null
  )
  const [dailySort, setDailySort] = useState<SortState<DailySortKey>>({
    key: "dateKey",
    direction: "desc",
  })
  const [campaignSort, setCampaignSort] = useState<SortState<CampaignSortKey>>({
    key: "totalConversations",
    direction: "desc",
  })
  const [tabulationSort, setTabulationSort] = useState<SortState<TabulationSortKey>>({
    key: "count",
    direction: "desc",
  })

  const handleDailySort = (key: DailySortKey, defaultDir: SortDirection = "desc") => {
    setDailySort((prev) => toggleSortState(prev, key, defaultDir))
  }
  const handleCampaignSort = (key: CampaignSortKey, defaultDir: SortDirection = "desc") => {
    setCampaignSort((prev) => toggleSortState(prev, key, defaultDir))
  }
  const handleTabulationSort = (key: TabulationSortKey, defaultDir: SortDirection = "desc") => {
    setTabulationSort((prev) => toggleSortState(prev, key, defaultDir))
  }

  const initialFetchedRef = useRef(Boolean(initialCached))
  const requestSeqRef = useRef(0)

  const currentKey = `${startDate}|${endDate}|${campaignId}`
  const hasPendingChanges = Boolean(appliedKey && currentKey !== appliedKey)
  const selectedSpanDays = useMemo(
    () => getDateSpanDays(startDate, endDate),
    [startDate, endDate]
  )

  const fetchExecutiveData = useCallback(
    async (options: { forceRefresh?: boolean } = {}) => {
      const key = `${startDate}|${endDate}|${campaignId}`

      if (!options.forceRefresh) {
        const cached = executiveSessionCache.get(key)
        if (cached) {
          setData(cached.data)
          setAppliedKey(key)
          setLastUpdated(cached.updatedAt)
          setErrorMessage(null)
          setLoading(false)
          return
        }
      }

      const seq = ++requestSeqRef.current
      setLoading(true)
      setErrorMessage(null)

      try {
        const db = createClient()
        const res = await generateExecutiveReport(db, {
          startDate,
          endDate,
          campaignId,
        })
        if (seq !== requestSeqRef.current) return

        const updatedAt = new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        })
        executiveSessionCache.set(key, { data: res, updatedAt })
        setData(res)
        setAppliedKey(key)
        setLastUpdated(updatedAt)
      } catch (err) {
        if (seq !== requestSeqRef.current) return
        console.error("[reports] executive query failed:", err)
        setErrorMessage(
          "Não foi possível consolidar o painel gerencial agora. Tente novamente."
        )
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false)
        }
      }
    },
    [startDate, endDate, campaignId]
  )

  // Auto-load once when entering BI (starts on Today -> fast);
  // subsequent filter edits run on-demand when clicking "Gerar BI".
  useEffect(() => {
    if (initialFetchedRef.current) return
    initialFetchedRef.current = true
    void fetchExecutiveData()
  }, [fetchExecutiveData])

  const sortedDailySeries = useMemo(() => {
    const rows = [...(data?.dailySeries ?? [])]
    const dir = dailySort.direction === "asc" ? 1 : -1
    rows.sort((a, b) => {
      switch (dailySort.key) {
        case "dateKey":
          return a.dateKey.localeCompare(b.dateKey) * dir
        case "avgWaitTmeSec":
          return compareNullableNum(
            a.avgWaitTmeSec > 0 ? a.avgWaitTmeSec : null,
            b.avgWaitTmeSec > 0 ? b.avgWaitTmeSec : null,
            dir
          )
        case "avgOperatorTmrSec":
          return compareNullableNum(
            a.avgOperatorTmrSec > 0 ? a.avgOperatorTmrSec : null,
            b.avgOperatorTmrSec > 0 ? b.avgOperatorTmrSec : null,
            dir
          )
        default:
          return ((a[dailySort.key] as number) - (b[dailySort.key] as number)) * dir
      }
    })
    return rows
  }, [data?.dailySeries, dailySort])

  const sortedCampaigns = useMemo(() => {
    const rows = [...(data?.campaignsComparison ?? [])]
    const dir = campaignSort.direction === "asc" ? 1 : -1
    rows.sort((a, b) => {
      switch (campaignSort.key) {
        case "campaignName":
          return a.campaignName.localeCompare(b.campaignName, "pt-BR") * dir
        case "clientOrCreditor":
          return a.clientOrCreditor.localeCompare(b.clientOrCreditor, "pt-BR") * dir
        case "avgTmeLabel":
          return compareNullableNum(
            parseDurationSecOrNull(a.avgTmeLabel),
            parseDurationSecOrNull(b.avgTmeLabel),
            dir
          )
        case "avgTmrLabel":
          return compareNullableNum(
            parseDurationSecOrNull(a.avgTmrLabel),
            parseDurationSecOrNull(b.avgTmrLabel),
            dir
          )
        default:
          return ((a[campaignSort.key] as number) - (b[campaignSort.key] as number)) * dir
      }
    })
    return rows
  }, [data?.campaignsComparison, campaignSort])

  const sortedTabulations = useMemo(() => {
    const rows = [...(data?.tabulationMatrix ?? [])]
    const dir = tabulationSort.direction === "asc" ? 1 : -1
    rows.sort((a, b) => {
      if (tabulationSort.key === "tabulation") {
        return a.tabulation.localeCompare(b.tabulation, "pt-BR") * dir
      }
      return ((a[tabulationSort.key] as number) - (b[tabulationSort.key] as number)) * dir
    })
    return rows
  }, [data?.tabulationMatrix, tabulationSort])

  const dailyTotals = useMemo(() => {
    const rows = data?.dailySeries ?? []
    if (rows.length <= 1) return null
    return rows.reduce(
      (acc, d) => ({
        broadcastSent: acc.broadcastSent + d.broadcastSent,
        inboundReplies: acc.inboundReplies + d.inboundReplies,
        activeConversations: acc.activeConversations + d.activeConversations,
        retainedAutoCount: acc.retainedAutoCount + d.retainedAutoCount,
        humanAttendedCount: acc.humanAttendedCount + d.humanAttendedCount,
        closedCount: acc.closedCount + d.closedCount,
        positiveOutcomesCount:
          acc.positiveOutcomesCount + d.positiveOutcomesCount,
      }),
      {
        broadcastSent: 0,
        inboundReplies: 0,
        activeConversations: 0,
        retainedAutoCount: 0,
        humanAttendedCount: 0,
        closedCount: 0,
        positiveOutcomesCount: 0,
      }
    )
  }, [data?.dailySeries])

  const handleExportCsv = () => {
    if (!data) return
    const csv = exportExecutiveReportToCsv(data)
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.setAttribute(
      "download",
      `fechamento_gerencial_${startDate}_a_${endDate}.csv`
    )
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  const showSkeleton = loading && !data
  const daysWithActivity = data?.dailySeries.length ?? 0

  return (
    <div className="space-y-6">
      {/* ================= TOP FILTER BAR (12-COLUMN ALIGNED) ================= */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          {/* Col 1..5: Carteira / Escopo */}
          <div className="lg:col-span-5">
            <label
              htmlFor="exec-campaign-select"
              className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
            >
              {isSales
                ? "Escopo do Funil / Equipe Comercial"
                : "Escopo da Carteira / Credor"}
            </label>
            <div className="relative">
              <Briefcase className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <select
                id="exec-campaign-select"
                value={campaignId}
                onChange={(e) => onCampaignChange(e.target.value)}
                className="h-9 w-full cursor-pointer appearance-none rounded-lg border border-border bg-background pr-8 pl-8 text-xs font-semibold text-foreground transition-colors hover:bg-muted/40 focus:border-primary focus:outline-none"
              >
                <option value="all">
                  {isSales
                    ? "Visão Consolidada (Todos os Funis / Equipes)"
                    : "Visão Consolidada (Todas as Carteiras)"}
                </option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {isSales
                      ? `Funil / Equipe: ${c.name}`
                      : `Carteira: ${c.name}`}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            </div>
          </div>

          {/* Col 6..9: Período / Data */}
          <div className="lg:col-span-4">
            <span className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Período de Fechamento
            </span>
            <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
              <PopoverTrigger className="flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/40">
                <span className="flex min-w-0 items-center gap-2 truncate">
                  <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="font-semibold text-foreground">
                    {dateLabel}
                  </span>
                  <span className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                    (
                    {startDate === endDate
                      ? formatYmdBr(startDate)
                      : `${formatYmdBr(startDate)} — ${formatYmdBr(endDate)}`}
                    )
                  </span>
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </PopoverTrigger>
              <PopoverContent
                className="w-auto border border-border bg-card p-3 shadow-xl"
                align="start"
              >
                <MiniCalendarPicker
                  initialStart={
                    startDate ? new Date(`${startDate}T12:00:00`) : null
                  }
                  initialEnd={endDate ? new Date(`${endDate}T12:00:00`) : null}
                  onApply={(start, end, label) => {
                    onDateChange(
                      format(start, "yyyy-MM-dd"),
                      format(end, "yyyy-MM-dd"),
                      label
                    )
                    setCalendarOpen(false)
                  }}
                  onCancel={() => setCalendarOpen(false)}
                />
              </PopoverContent>
            </Popover>
          </div>

          {/* Col 10..12: Ações */}
          <div className="lg:col-span-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              <span>Ações</span>
              {lastUpdated && (
                <span className="font-mono text-[10px] font-normal lowercase tabular-nums">
                  às {lastUpdated}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void fetchExecutiveData({
                    forceRefresh: !hasPendingChanges,
                  })
                }
                disabled={loading}
                className={cn(
                  "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-all disabled:opacity-50",
                  hasPendingChanges
                    ? "border-primary bg-primary text-primary-foreground shadow-2xs ring-2 ring-primary/25 hover:bg-primary/90"
                    : "border-border bg-background text-foreground hover:bg-muted"
                )}
              >
                {hasPendingChanges ? (
                  <Play className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <RefreshCw
                    className={cn("h-3.5 w-3.5", loading && "animate-spin")}
                  />
                )}
                <span>{hasPendingChanges ? "Gerar BI" : "Atualizar"}</span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={loading || !data}
                className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-3 text-xs font-semibold text-primary shadow-2xs transition-colors hover:bg-primary/20 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Exportar CSV</span>
              </button>
            </div>
          </div>
        </div>

        {/* Smart volume hint for ranges > 15 days */}
        {selectedSpanDays > 15 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              Período de{" "}
              <strong className="tabular-nums">
                {formatInt(selectedSpanDays)} dias
              </strong>{" "}
              selecionado. Consultas longas consolidam maior volume de dados —
              ajuste os filtros e clique em <strong>Gerar BI</strong> quando
              estiver pronto.
            </span>
          </div>
        )}
      </div>

      {/* ================= ERROR BANNER ================= */}
      {errorMessage && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/[0.06] px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {errorMessage}
          </span>
          <button
            type="button"
            onClick={() => void fetchExecutiveData({ forceRefresh: true })}
            className="cursor-pointer rounded-md border border-rose-500/30 bg-background px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-500/10 dark:text-rose-300"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {/* ================= EXECUTIVE KPI STRIP (4 CARDS) ================= */}
      <div
        className={cn(
          "grid grid-cols-1 gap-3 transition-opacity sm:grid-cols-2 lg:grid-cols-4",
          loading && data && "opacity-70"
        )}
      >
        {/* KPI 1: Acionamentos & Resposta */}
        <div className="flex flex-col justify-between rounded-xl border border-primary/25 bg-primary/[0.04] p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Acionamentos & Resposta
            </span>
            <TrendingUp className="h-4 w-4 text-primary" />
          </div>
          {showSkeleton ? (
            <div className="mt-2.5 space-y-2 animate-pulse">
              <div className="h-7 w-28 rounded-md bg-muted/70" />
              <div className="h-3.5 w-40 rounded bg-muted/50" />
            </div>
          ) : (
            <>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                  {data ? formatInt(data.kpis.totalBroadcastSent) : "—"}
                </span>
                {data && (
                  <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                    {formatPct(data.kpis.broadcastReplyRate)} resp.
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {data ? (
                  <>
                    Entrega Meta:{" "}
                    <strong className="font-semibold text-foreground/80">
                      {formatPct(data.kpis.broadcastDeliveryRate)}
                    </strong>{" "}
                    ({formatInt(data.kpis.totalBroadcastDelivered)})
                    {data.kpis.totalBroadcastClicks > 0 && (
                      <> · {formatInt(data.kpis.totalBroadcastClicks)} cliques</>
                    )}
                  </>
                ) : (
                  "Sem dados no período"
                )}
              </p>
            </>
          )}
        </div>

        {/* KPI 2: Conversas Ativas & Atendimento */}
        <div className="flex flex-col justify-between rounded-xl border border-border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Conversas Ativas & Atendimento
            </span>
            <MessagesSquare className="h-4 w-4 text-sky-500" />
          </div>
          {showSkeleton ? (
            <div className="mt-2.5 space-y-2 animate-pulse">
              <div className="h-7 w-20 rounded-md bg-muted/70" />
              <div className="h-3.5 w-44 rounded bg-muted/50" />
            </div>
          ) : (
            <>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                  {data ? formatInt(data.kpis.totalConversations) : "—"}
                </span>
                {data && (
                  <span className="font-mono text-xs font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                    {formatPct(data.kpis.attendedRate)} atendidas
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {data ? (
                  <>
                    <strong className="font-semibold text-foreground/80">
                      {formatInt(data.kpis.humanAttendedTotal)}
                    </strong>{" "}
                    {isSales ? "consultor" : "humano"} ·{" "}
                    <strong className="font-semibold text-foreground/80">
                      {formatInt(data.kpis.autoRetainedTotal)}
                    </strong>{" "}
                    Robô/IA ·{" "}
                    <strong className="font-semibold text-foreground/80">
                      {formatInt(data.kpis.queueWaitingTotal)}
                    </strong>{" "}
                    na fila
                  </>
                ) : (
                  "Sem conversas no período"
                )}
              </p>
            </>
          )}
        </div>

        {/* KPI 3: TME & TMR */}
        <div className="flex flex-col justify-between rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              {isSales
                ? "TME (1ª Resp) & TMR Consultor"
                : "TME (1ª Resp) & TMR Operador"}
            </span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          {showSkeleton ? (
            <div className="mt-2.5 space-y-2 animate-pulse">
              <div className="h-7 w-24 rounded-md bg-muted/70" />
              <div className="h-3.5 w-44 rounded bg-muted/50" />
            </div>
          ) : (
            <>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                  {data ? data.kpis.avgOperatorTmrLabel : "—"}
                </span>
                {data && (
                  <span className="font-mono text-xs font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                    1ª resp: {data.kpis.avgWaitTmeLabel}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {isSales
                  ? "Tempo médio que o consultor leva para responder o lead"
                  : "Tempo médio que o operador leva para responder o devedor"}
              </p>
            </>
          )}
        </div>

        {/* KPI 4: Desfechos Positivos */}
        <div className="flex flex-col justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              {isSales
                ? "Desfechos Positivos (Vendas + Retornos)"
                : "Desfechos Positivos (Acordos + Promessas)"}
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          {showSkeleton ? (
            <div className="mt-2.5 space-y-2 animate-pulse">
              <div className="h-7 w-16 rounded-md bg-muted/70" />
              <div className="h-3.5 w-44 rounded bg-muted/50" />
            </div>
          ) : (
            <>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                  {data ? formatInt(data.kpis.positiveOutcomesTotal) : "—"}
                </span>
                {data && (
                  <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {formatPct(data.kpis.positiveOutcomeRate)} conv.
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {isSales
                  ? "Negócios ganhos no funil + agendamentos/retornos comerciais"
                  : "Acordos ganhos no funil + retornos/promessas agendados"}
              </p>
            </>
          )}
        </div>
      </div>

      {/* ================= BLOCO 2A & 2B: IMPACTO DO TMR NO ABANDONO + FUNIL DE MATURAÇÃO ================= */}
      <div
        className={cn(
          "grid grid-cols-1 gap-5 transition-opacity lg:grid-cols-12",
          loading && data && "opacity-70"
        )}
      >
        {/* 2A. Impacto do Tempo de Resposta do Operador no Abandono do Devedor (7 cols) */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs lg:col-span-7">
          <div className="border-b border-border bg-muted/20 px-5 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-foreground">
                {isSales
                  ? "Impacto da Demora do Consultor na Perda do Lead (TMR × Vendas)"
                  : "Impacto da Demora do Operador no Abandono do Devedor (TMR × Conversão)"}
              </h2>
              <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                Auditoria de Pico
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {isSales
                ? "Mostra quantos leads continuam avançando vs. quantos esfriam/abandonam conforme o tempo que o consultor demora para responder."
                : "Mostra quantos devedores continuam negociando vs. quantos esfriam/abandonam conforme o tempo que o operador demora para responder."}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  <th className="px-4 py-3">
                    {isSales
                      ? "Faixa de Tempo do Consultor"
                      : "Faixa de Tempo do Operador"}
                  </th>
                  <th className="px-3 py-3 text-right">Conversas</th>
                  <th className="px-3 py-3 text-right">
                    {isSales ? "Lead Continuou" : "Devedor Continuou"}
                  </th>
                  <th className="px-3 py-3 text-right">Esfriou (Abandono)</th>
                  <th className="px-4 py-3 text-right">
                    {isSales ? "Venda / Agendamento" : "Acordo / Promessa"}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {showSkeleton
                  ? Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i} className="animate-pulse">
                        <td className="px-4 py-3.5">
                          <div className="h-4 w-48 rounded bg-muted/60" />
                        </td>
                        <td className="px-3 py-3.5 text-right">
                          <div className="ml-auto h-4 w-10 rounded bg-muted/60" />
                        </td>
                        <td className="px-3 py-3.5 text-right">
                          <div className="ml-auto h-4 w-14 rounded bg-muted/60" />
                        </td>
                        <td className="px-3 py-3.5 text-right">
                          <div className="ml-auto h-4 w-14 rounded bg-muted/60" />
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <div className="ml-auto h-4 w-14 rounded bg-muted/60" />
                        </td>
                      </tr>
                    ))
                  : (data?.tmrCorrelation ?? []).map((b) => {
                      const hasRows = b.conversationsCount > 0
                      return (
                        <tr key={b.id} className="hover:bg-muted/25">
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                                  BADGE_TONE_CLASSES[b.tone]
                                )}
                              >
                                {b.rangeBadge}
                              </span>
                              <span className="font-medium text-foreground">
                                {b.bucketLabel}
                              </span>
                            </div>
                          </td>
                          <td
                            className={cn(
                              "px-3 py-3.5 text-right font-mono font-semibold tabular-nums",
                              hasRows
                                ? "text-foreground"
                                : "text-muted-foreground"
                            )}
                          >
                            {formatInt(b.conversationsCount)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            <span
                              className={cn(
                                "font-semibold",
                                b.continuedCount > 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-muted-foreground"
                              )}
                            >
                              {formatPct(b.continuedPercent)}
                            </span>{" "}
                            <span className="text-[11px] text-muted-foreground">
                              ({formatInt(b.continuedCount)})
                            </span>
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            <span
                              className={cn(
                                "font-semibold",
                                b.abandonedCount === 0
                                  ? "text-muted-foreground"
                                  : b.abandonedPercent >= 40
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-foreground"
                              )}
                            >
                              {formatPct(b.abandonedPercent)}
                            </span>{" "}
                            <span className="text-[11px] text-muted-foreground">
                              ({formatInt(b.abandonedCount)})
                            </span>
                          </td>
                          <td
                            className={cn(
                              "px-4 py-3.5 text-right font-mono tabular-nums",
                              b.positiveOutcomeCount > 0
                                ? "font-semibold text-primary"
                                : "text-muted-foreground"
                            )}
                          >
                            {formatPct(b.positiveOutcomePercent)}{" "}
                            <span className="text-[11px] font-normal text-muted-foreground">
                              ({formatInt(b.positiveOutcomeCount)})
                            </span>
                          </td>
                        </tr>
                      )
                    })}
              </tbody>
            </table>
          </div>

          {/* Reaction Time Strip Inside Card Footer */}
          <div className="mt-auto border-t border-border bg-muted/15 px-5 py-3.5">
            <span className="block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              {isSales
                ? "Velocidade de Reação do Lead após o Contato / Disparo"
                : "Velocidade de Reação do Devedor após o Envio da Ação"}
            </span>
            <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {showSkeleton
                ? Array.from({ length: 4 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-20 animate-pulse rounded-lg border border-border/80 bg-background p-2.5"
                    >
                      <div className="h-4 w-16 rounded bg-muted/60" />
                      <div className="mt-2 h-3 w-24 rounded bg-muted/50" />
                      <div className="mt-1.5 h-2.5 w-20 rounded bg-muted/40" />
                    </div>
                  ))
                : (data?.reactionTimes ?? []).map((rt, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col justify-between rounded-lg border border-border/80 bg-background p-2.5"
                    >
                      <div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span
                            className={cn(
                              "font-mono text-sm font-bold tabular-nums",
                              rt.count > 0
                                ? "text-foreground"
                                : "text-muted-foreground"
                            )}
                          >
                            {formatPct(rt.percent)}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {formatInt(rt.count)} resp
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] font-semibold text-foreground">
                          {rt.label}
                        </p>
                        <p className="text-[10px] leading-snug text-muted-foreground">
                          {rt.sublabel}
                        </p>
                      </div>
                      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary/80 transition-all duration-300"
                          style={{
                            width: `${
                              rt.count > 0 ? Math.max(3, rt.percent) : 0
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
            </div>
          </div>
        </div>

        {/* 2B. Funil Completo de Maturação da Ação (5 cols) */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs lg:col-span-5">
          <div className="border-b border-border bg-muted/20 px-5 py-3.5">
            <h2 className="text-sm font-bold text-foreground">
              Funil de Maturação da Ação (Do Disparo ao Desfecho)
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Conversão acumulada desde o envio até a tabulação positiva no
              período.
            </p>
          </div>

          <div className="flex-1 space-y-2.5 p-5">
            {showSkeleton
              ? Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="space-y-1.5 animate-pulse">
                    <div className="flex items-center justify-between">
                      <div className="h-3.5 w-44 rounded bg-muted/60" />
                      <div className="h-3.5 w-20 rounded bg-muted/60" />
                    </div>
                    <div className="h-2 w-full rounded-full bg-muted/50" />
                  </div>
                ))
              : (data?.actionFunnel ?? []).map((stage) => {
                  const isZero = stage.count === 0
                  const barWidth = isZero
                    ? 0
                    : Math.max(2.5, Math.min(100, stage.percentOfTop))
                  return (
                    <div key={stage.step} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={cn(
                            "truncate font-medium",
                            isZero ? "text-muted-foreground" : "text-foreground"
                          )}
                        >
                          <strong className="mr-1.5 font-mono text-muted-foreground tabular-nums">
                            {stage.step}.
                          </strong>
                          {adaptFunnelLabel(stage.label, isSales)}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums">
                          <span
                            className={cn(
                              "font-bold",
                              isZero
                                ? "text-muted-foreground"
                                : "text-foreground"
                            )}
                          >
                            {formatInt(stage.count)}
                          </span>
                          <span className="min-w-[56px] text-right text-[11px] text-muted-foreground">
                            ({formatPct(stage.percentOfTop)})
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        {barWidth > 0 && (
                          <div
                            className="h-full rounded-full bg-primary transition-all duration-300"
                            style={{ width: `${barWidth}%` }}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
          </div>
        </div>
      </div>

      {/* ================= BLOCO 2C: MAPA DE ABANDONO (ONDE OS DEVEDORES ESTÃO PARANDO) ================= */}
      <div
        className={cn(
          "overflow-hidden rounded-xl border border-border bg-card shadow-xs transition-opacity",
          loading && data && "opacity-70"
        )}
      >
        <div className="flex flex-col gap-2 border-b border-border bg-muted/20 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <TrendingDown className="h-4 w-4 text-rose-500" />
              <h2 className="text-sm font-bold text-foreground">
                {isSales
                  ? "Mapa de Abandono — Onde os Leads Estão Parando de Responder"
                  : "Mapa de Abandono — Onde os Devedores Estão Parando de Responder"}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Classificação automática do ponto exato de parada (fila, triagem/CPF, proposta/valores, 1ª abordagem ou recusa) e volume ainda resgatável na janela gratuita de 24h.
            </p>
          </div>
          {!showSkeleton && data && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="rounded-md border border-border bg-background px-2.5 py-1 font-semibold text-foreground">
                {formatInt(data.dropoffTotalCount)} parados
              </span>
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                {formatInt(data.dropoffRescuable24hTotal)} resgatáveis 24h
              </span>
            </div>
          )}
        </div>

        <div className="p-5">
          {showSkeleton ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 animate-pulse">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="space-y-2 rounded-lg border border-border/70 p-3.5">
                  <div className="h-4 w-48 rounded bg-muted/60" />
                  <div className="h-2 w-full rounded-full bg-muted/50" />
                  <div className="h-3 w-56 rounded bg-muted/40" />
                </div>
              ))}
            </div>
          ) : (data?.dropoffBreakdown ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Nenhum ponto de abandono detectado nas conversas do período selecionado.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {(data?.dropoffBreakdown ?? []).map((dr) => {
                const barWidth = Math.max(3, Math.min(100, dr.sharePercent))
                const barToneClass =
                  dr.tone === "danger"
                    ? "bg-rose-500"
                    : dr.tone === "warning"
                      ? "bg-amber-500"
                      : dr.tone === "primary"
                        ? "bg-primary"
                        : dr.tone === "info"
                          ? "bg-sky-500"
                          : "bg-muted-foreground/60"
                return (
                  <div
                    key={dr.stageKey}
                    className="flex flex-col justify-between rounded-xl border border-border/80 bg-background/60 p-3.5 transition-colors hover:border-border"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            BADGE_TONE_CLASSES[dr.tone]
                          )}
                        >
                          {isSales ? dr.salesLabel : dr.label}
                        </span>
                        <div className="flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums">
                          <span className="text-sm font-bold text-foreground">
                            {formatInt(dr.count)}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            ({formatPct(dr.sharePercent)})
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn("h-full rounded-full transition-all duration-300", barToneClass)}
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-muted-foreground">{dr.reasonHint}</span>
                      {dr.rescuable24hCount > 0 && (
                        <span className="shrink-0 font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {formatInt(dr.rescuable24hCount)} na janela 24h
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* ================= BLOCO 1: FECHAMENTO DIÁRIO DA OPERAÇÃO ================= */}
      <div
        className={cn(
          "overflow-hidden rounded-xl border border-border bg-card shadow-xs transition-opacity",
          loading && data && "opacity-70"
        )}
      >
        <div className="flex flex-col gap-1 border-b border-border bg-muted/20 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <CalendarRange className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-bold text-foreground">
                Fechamento Diário da Operação (Série Histórica do Período)
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Balanço consolidado dia a dia de acionamentos, respostas, divisão
              Robô/IA vs. Humano, tempos (TME/TMR) e desfechos.
            </p>
          </div>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {formatInt(daysWithActivity)}{" "}
            {daysWithActivity === 1
              ? "dia com movimentação"
              : "dias com movimentação"}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                <SortableHeader label="Data" sortKey="dateKey" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" className="px-4 py-3" />
                <SortableHeader label="Disparos Enviados" sortKey="broadcastSent" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label={isSales ? "Msgs de Leads" : "Msgs de Devedores"} sortKey="inboundReplies" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label="Conversas Ativas" sortKey="activeConversations" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label="100% Robô / IA" sortKey="retainedAutoCount" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label={isSales ? "Atend. Consultor" : "Atend. Humano"} sortKey="humanAttendedCount" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label="TME (1ª Resp)" sortKey="avgWaitTmeSec" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label={isSales ? "TMR Consultor" : "TMR Operador"} sortKey="avgOperatorTmrSec" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label="Encerradas" sortKey="closedCount" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
                <SortableHeader label={isSales ? "Vendas / Retornos" : "Acordos / Promessas"} sortKey="positiveOutcomesCount" activeSort={dailySort} onSort={handleDailySort} defaultDirection="desc" align="right" className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {showSkeleton ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    {Array.from({ length: 10 }).map((__, j) => (
                      <td key={j} className="px-4 py-3">
                        <div className="h-4 w-16 rounded bg-muted/60" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : sortedDailySeries.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="px-6 py-8 text-center text-muted-foreground"
                  >
                    Nenhuma movimentação registrada no intervalo selecionado.
                  </td>
                </tr>
              ) : (
                sortedDailySeries.map((d) => (
                  <tr key={d.dateKey} className="hover:bg-muted/25">
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-foreground tabular-nums">
                      {d.dateLabel}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatInt(d.broadcastSent)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatInt(d.inboundReplies)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                      {formatInt(d.activeConversations)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-sky-600 dark:text-sky-400 tabular-nums">
                      {formatInt(d.retainedAutoCount)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatInt(d.humanAttendedCount)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {d.avgWaitTmeLabel}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {d.avgOperatorTmrLabel}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatInt(d.closedCount)}
                    </td>
                    <td
                      className={cn(
                        "px-4 py-3 text-right font-mono font-semibold tabular-nums",
                        d.positiveOutcomesCount > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-muted-foreground"
                      )}
                    >
                      {formatInt(d.positiveOutcomesCount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {dailyTotals && data && (
              <tfoot>
                <tr className="border-t border-border bg-muted/35 font-mono text-xs font-bold text-foreground tabular-nums">
                  <td className="px-4 py-3 font-sans text-[11px] tracking-wider uppercase">
                    Consolidado ({formatInt(daysWithActivity)}d)
                  </td>
                  <td className="px-4 py-3 text-right">
                    {formatInt(dailyTotals.broadcastSent)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {formatInt(dailyTotals.inboundReplies)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {formatInt(dailyTotals.activeConversations)}
                  </td>
                  <td className="px-4 py-3 text-right text-sky-600 dark:text-sky-400">
                    {formatInt(dailyTotals.retainedAutoCount)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {formatInt(dailyTotals.humanAttendedCount)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {data.kpis.avgWaitTmeLabel}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {data.kpis.avgOperatorTmrLabel}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {formatInt(dailyTotals.closedCount)}
                  </td>
                  <td className="px-4 py-3 text-right text-emerald-600 dark:text-emerald-400">
                    {formatInt(dailyTotals.positiveOutcomesCount)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* ================= BLOCO 3: COMPARATIVO CONSOLIDADO POR CARTEIRA / CREDOR ================= */}
      <div
        className={cn(
          "overflow-hidden rounded-xl border border-border bg-card shadow-xs transition-opacity",
          loading && data && "opacity-70"
        )}
      >
        <div className="border-b border-border bg-muted/20 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">
              {isSales
                ? "Comparativo Consolidado por Funil / Equipe Comercial"
                : "Comparativo Consolidado por Carteira / Credor"}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {isSales
              ? "Eficiência comercial, qualificação automática, tempos de resposta e fechamentos comparados entre funis e equipes."
              : "Eficiência operacional, retenção automática, tempos de atendimento e conversão comparados entre carteiras."}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                <SortableHeader label={isSales ? "Funil / Equipe" : "Carteira"} sortKey="campaignName" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="asc" className="px-4 py-3" />
                <SortableHeader label={isSales ? "Segmento / Origem" : "Cliente / Credor"} sortKey="clientOrCreditor" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="asc" className="px-4 py-3" />
                <SortableHeader label={isSales ? "Consultores" : "Operadores"} sortKey="operatorsCount" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label={isSales ? "Leads Qualificados" : "CPFs Triados"} sortKey="cpfsTriaged" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label="Conversas" sortKey="totalConversations" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label="% Retido Robô/IA" sortKey="autoRetainedPercent" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label="TME Médio" sortKey="avgTmeLabel" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label="TMR Médio" sortKey="avgTmrLabel" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label={isSales ? "Agendamentos" : "Promessas"} sortKey="promisesCount" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label={isSales ? "Vendas / Ganhos" : "Acordos"} sortKey="agreementsCount" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                <SortableHeader label="Conversão (%)" sortKey="positiveConversionPercent" activeSort={campaignSort} onSort={handleCampaignSort} defaultDirection="desc" align="right" className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {showSkeleton ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    {Array.from({ length: 11 }).map((__, j) => (
                      <td key={j} className="px-3 py-3">
                        <div className="h-4 w-14 rounded bg-muted/60" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : sortedCampaigns.length === 0 ? (
                <tr>
                  <td
                    colSpan={11}
                    className="px-6 py-8 text-center text-muted-foreground"
                  >
                    Nenhuma carteira com atendimentos no período selecionado.
                  </td>
                </tr>
              ) : (
                sortedCampaigns.map((c) => (
                  <tr key={c.campaignId} className="hover:bg-muted/25">
                    <td className="px-4 py-3 font-semibold text-foreground">
                      {c.campaignName}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {c.clientOrCreditor}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {formatInt(c.operatorsCount)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {formatInt(c.cpfsTriaged)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">
                      {formatInt(c.totalConversations)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {formatPct(c.autoRetainedPercent)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {c.avgTmeLabel}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {c.avgTmrLabel}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {formatInt(c.promisesCount)}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-3 text-right font-mono font-semibold tabular-nums",
                        c.agreementsCount > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-muted-foreground"
                      )}
                    >
                      {formatInt(c.agreementsCount)}
                    </td>
                    <td
                      className={cn(
                        "px-4 py-3 text-right font-mono font-bold tabular-nums",
                        c.positiveConversionPercent > 0
                          ? "text-primary"
                          : "text-muted-foreground"
                      )}
                    >
                      {formatPct(c.positiveConversionPercent)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ================= BLOCO 4 & 5: EFICIÊNCIA DOS CANAIS (ROBÔ/IA/HUMANO) + MATRIZ DE TABULAÇÕES ================= */}
      <div
        className={cn(
          "grid grid-cols-1 gap-5 transition-opacity lg:grid-cols-12",
          loading && data && "opacity-70"
        )}
      >
        {/* Bloco 4: Eficiência Robô / IA / Humano (6 cols) */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs lg:col-span-6">
          <div className="border-b border-border bg-muted/20 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-bold text-foreground">
                Eficiência por Canal: Robô (Fluxo) + IA vs. Humano
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Participação, duração média e resolução de cada modelo de
              atendimento.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  <th className="px-4 py-3">Modalidade de Atendimento</th>
                  <th className="px-3 py-3 text-right">Conversas</th>
                  <th className="px-3 py-3 text-right">% Share</th>
                  <th className="px-3 py-3 text-right">TMA Médio</th>
                  <th className="px-4 py-3 text-right">Desfecho Positivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {showSkeleton ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      {Array.from({ length: 5 }).map((__, j) => (
                        <td key={j} className="px-3 py-3">
                          <div className="h-4 w-16 rounded bg-muted/60" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : (data?.channelsEfficiency ?? []).length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-6 py-8 text-center text-muted-foreground"
                    >
                      Nenhum atendimento registrado no período.
                    </td>
                  </tr>
                ) : (
                  (data?.channelsEfficiency ?? []).map((ch) => (
                    <tr key={ch.channelKey} className="hover:bg-muted/25">
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            BADGE_TONE_CLASSES[ch.badgeTone]
                          )}
                        >
                          {ch.channelLabel}
                        </span>
                      </td>
                      <td
                        className={cn(
                          "px-3 py-3 text-right font-mono font-semibold tabular-nums",
                          ch.conversationsCount > 0
                            ? "text-foreground"
                            : "text-muted-foreground"
                        )}
                      >
                        {formatInt(ch.conversationsCount)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-muted-foreground tabular-nums">
                        {formatPct(ch.sharePercent)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums">
                        {ch.avgDurationLabel}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-3 text-right font-mono tabular-nums",
                          ch.positiveOutcomesCount > 0
                            ? "font-semibold text-emerald-600 dark:text-emerald-400"
                            : "text-muted-foreground"
                        )}
                      >
                        {formatInt(ch.positiveOutcomesCount)}{" "}
                        <span className="text-[11px] font-normal text-muted-foreground">
                          ({formatPct(ch.positiveRatePercent)})
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Fluxos Conversacionais Sub-table if any flow ran */}
          {(data?.flowsEfficiency ?? []).length > 0 && (
            <div className="border-t border-border bg-muted/10 px-5 py-3">
              <span className="block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                Desempenho por Fluxo do Robô (Retenção vs. Parada)
              </span>
              <div className="mt-2 space-y-1.5">
                {(data?.flowsEfficiency ?? []).map((fl) => (
                  <div
                    key={fl.flowId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-foreground">
                        {fl.flowName}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                        Nó principal: {fl.topStopNode}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                      <span>{formatInt(fl.totalRuns)} exec.</span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {formatInt(fl.completedInBot)} concluídos (
                        {formatPct(fl.retentionPercent)})
                      </span>
                      <span className="text-primary">
                        {formatInt(fl.handedOffToHuman)} transbordos
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Bloco 5: Matriz de Tabulações e Quem Encerrou (6 cols) */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs lg:col-span-6">
          <div className="border-b border-border bg-muted/20 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <GitMerge className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-bold text-foreground">
                Matriz de Tabulações, Finalizações e Quem Encerrou
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Distribuição percentual dos desfechos de atendimento e quem
              realizou o encerramento.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  <SortableHeader label="Tabulação / Desfecho" sortKey="tabulation" activeSort={tabulationSort} onSort={handleTabulationSort} defaultDirection="asc" className="px-4 py-3" />
                  <SortableHeader label="Qtd." sortKey="count" activeSort={tabulationSort} onSort={handleTabulationSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                  <SortableHeader label="% Total" sortKey="sharePercent" activeSort={tabulationSort} onSort={handleTabulationSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                  <SortableHeader label="Enc. Operador" sortKey="closedByOperator" activeSort={tabulationSort} onSort={handleTabulationSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                  <SortableHeader label="Enc. Robô/IA" sortKey="closedByAuto" activeSort={tabulationSort} onSort={handleTabulationSort} defaultDirection="desc" align="right" className="px-3 py-3" />
                  <th className="px-4 py-3">Operador Destaque</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {showSkeleton ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      {Array.from({ length: 6 }).map((__, j) => (
                        <td key={j} className="px-3 py-3">
                          <div className="h-4 w-14 rounded bg-muted/60" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : sortedTabulations.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-6 py-8 text-center text-muted-foreground"
                    >
                      Nenhuma tabulação registrada no período selecionado.
                    </td>
                  </tr>
                ) : (
                  sortedTabulations.map((tm, idx) => (
                    <tr key={idx} className="hover:bg-muted/25">
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            BADGE_TONE_CLASSES[tm.categoryTone]
                          )}
                        >
                          {tm.tabulation}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">
                        {formatInt(tm.count)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-muted-foreground tabular-nums">
                        {formatPct(tm.sharePercent)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums">
                        {formatInt(tm.closedByOperator)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums">
                        {formatInt(tm.closedByAuto)}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {tm.topOperatorName}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
