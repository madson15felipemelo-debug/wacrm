"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { differenceInCalendarDays, format } from "date-fns"
import { createClient } from "@/lib/supabase/client"
import { useCrmViewMode } from "@/hooks/use-crm-view-mode"
import { cn } from "@/lib/utils"
import {
  adaptTextToSalesMode,
  exportAnalyticalReportToCsv,
  generateAnalyticalReport,
  getAnalyticalReportDefinitions,
  type AnalyticalReportId,
  type AnalyticalReportResult,
} from "@/lib/reports/analytical-reports"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { MiniCalendarPicker } from "@/components/dashboard/mini-calendar-picker"
import { ExecutiveReportsView } from "@/components/reports/executive-reports-view"
import { ReportsCatalogHub } from "@/components/reports/reports-catalog-hub"
import {
  SortableHeader,
  toggleSortState,
  type SortDirection,
  type SortState,
} from "@/components/ui/sortable-header"
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Briefcase,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Play,
  RefreshCw,
  Search,
  Users,
} from "lucide-react"

function toLocalYmd(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

function formatYmdBr(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd
  const [y, m, d] = ymd.split("-")
  return `${d}/${m}/${y}`
}

function formatSummaryValue(value: string | number): string {
  if (typeof value === "number") return value.toLocaleString("pt-BR")
  return value
}

function getDateSpanDays(startYmd: string, endYmd: string): number {
  const s = new Date(`${startYmd}T12:00:00`)
  const e = new Date(`${endYmd}T12:00:00`)
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 1
  return Math.max(1, differenceInCalendarDays(e, s) + 1)
}

const NON_SORTABLE_COLUMN_RE =
  /reply_text|first_reply|error|snippet|message|comment|note|observ|summary|reason|motivo|detail|preview/i

function isAnalyticalColumnSortable(col: { key: string; type?: string }): boolean {
  if (col.type === "phone") return false
  if (NON_SORTABLE_COLUMN_RE.test(col.key)) return false
  return true
}

function parseBrDateTimeMs(text: string): number | null {
  const m = text.match(/(\d{2})\/(\d{2})\/(\d{4})(?:[,\s]+(\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (!m) return null
  const [, dd, mm, yyyy, hh = "0", min = "0", ss = "0"] = m
  const ms = new Date(
    Number(yyyy),
    Number(mm) - 1,
    Number(dd),
    Number(hh),
    Number(min),
    Number(ss)
  ).getTime()
  return Number.isNaN(ms) ? null : ms
}

function parseCompactDurationSec(text: string): number | null {
  const cleaned = text.trim()
  if (!/^(?:\d+d\s*)?(?:\d+h\s*)?(?:\d+m\s*)?(?:\d+s)?$/.test(cleaned)) return null
  let total = 0
  let matched = false
  const d = cleaned.match(/(\d+)d/)
  const h = cleaned.match(/(\d+)h/)
  const m = cleaned.match(/(\d+)m/)
  const s = cleaned.match(/(\d+)s/)
  if (d) { total += Number(d[1]) * 86400; matched = true }
  if (h) { total += Number(h[1]) * 3600; matched = true }
  if (m) { total += Number(m[1]) * 60; matched = true }
  if (s) { total += Number(s[1]); matched = true }
  return matched ? total : null
}

function extractSortableValue(
  cell: { text?: string; raw?: string | number | null } | undefined,
  colType?: string
): { empty: boolean; num: number | null; str: string } {
  const text = String(cell?.text ?? "").trim()
  if (!text || text === "—" || text === "-") {
    return { empty: true, num: null, str: "" }
  }
  if (typeof cell?.raw === "number" && Number.isFinite(cell.raw)) {
    return { empty: false, num: cell.raw, str: text }
  }
  if (colType === "datetime") {
    const dt = parseBrDateTimeMs(text)
    if (dt !== null) return { empty: false, num: dt, str: text }
  }
  const dur = parseCompactDurationSec(text)
  if (dur !== null) return { empty: false, num: dur, str: text }

  if (
    colType === "currency" ||
    colType === "percent" ||
    /^-?(?:R\$\s*)?\d{1,3}(?:\.\d{3})*(?:,\d+)?%?$/.test(text) ||
    /^-?\d+(?:[.,]\d+)?%?$/.test(text)
  ) {
    const normalized = text
      .replace(/R\$/g, "")
      .replace(/%/g, "")
      .replace(/\s+/g, "")
      .replace(/\./g, "")
      .replace(",", ".")
    const parsed = Number(normalized)
    if (Number.isFinite(parsed)) {
      return { empty: false, num: parsed, str: text }
    }
  }
  return { empty: false, num: null, str: text }
}

interface ReportQueryParams {
  reportId: AnalyticalReportId
  startDate: string
  endDate: string
  campaignId: string
  operatorId: string
  channelFilter: "all" | "human" | "bot" | "ai"
}

function buildCacheKey(p: ReportQueryParams): string {
  return `${p.reportId}|${p.startDate}|${p.endDate}|${p.campaignId}|${p.operatorId}|${p.channelFilter}`
}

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

const SUMMARY_TONE_CLASSES: Record<string, string> = {
  default: "border-border bg-card",
  primary: "border-primary/25 bg-primary/[0.04]",
  success: "border-emerald-500/25 bg-emerald-500/[0.04]",
  warning: "border-amber-500/25 bg-amber-500/[0.04]",
  danger: "border-rose-500/25 bg-rose-500/[0.04]",
}

export default function ReportsPage() {
  const { crmViewMode } = useCrmViewMode()
  const [segmentView, setSegmentView] = useState<"collection" | "sales">("collection")

  useEffect(() => {
    if (crmViewMode === "collection") {
      setSegmentView("collection")
    } else if (crmViewMode === "sales") {
      setSegmentView("sales")
    }
  }, [crmViewMode])

  const effectiveSegment: "collection" | "sales" =
    crmViewMode === "collection"
      ? "collection"
      : crmViewMode === "sales"
      ? "sales"
      : segmentView
  const isSales = effectiveSegment === "sales"

  // 2-Part Module Switcher ('part1_analytical' | 'part2_executive')
  const [activePart, setActivePart] = useState<"part1_analytical" | "part2_executive">("part1_analytical")

  // Null = opens instantaneously (0 ms) on the visual Reports Catalog Hub.
  const [activeReportId, setActiveReportId] = useState<AnalyticalReportId | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)

  // Always default to TODAY (fast, lightweight query)
  const initialDates = useMemo(() => {
    const today = toLocalYmd(new Date())
    return {
      start: today,
      end: today,
      label: "Hoje",
    }
  }, [])

  const [startDate, setStartDate] = useState<string>(initialDates.start)
  const [endDate, setEndDate] = useState<string>(initialDates.end)
  const [dateLabel, setDateLabel] = useState<string>(initialDates.label)
  const [campaignId, setCampaignId] = useState<string>("all")
  const [operatorId, setOperatorId] = useState<string>("all")
  const [channelFilter, setChannelFilter] = useState<"all" | "human" | "bot" | "ai">("all")
  const [searchQuery, setSearchQuery] = useState<string>("")

  // Filter Option Lists (lightweight metadata)
  const [campaigns, setCampaigns] = useState<{ id: string; name: string }[]>([])
  const [operators, setOperators] = useState<{ id: string; name: string }[]>([])

  // Report Data + In-Session Cache + Stale Request Guard
  const [reportData, setReportData] = useState<AnalyticalReportResult | null>(null)
  const [appliedKey, setAppliedKey] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<string>("")
  const [cachedReportIds, setCachedReportIds] = useState<Set<string>>(() => new Set())

  const reportCacheRef = useRef<Map<string, { data: AnalyticalReportResult; updatedAt: string }>>(
    new Map()
  )
  const requestSeqRef = useRef<number>(0)

  // Pagination & Smart Table Sorting
  const [currentPage, setCurrentPage] = useState<number>(1)
  const [pageSize, setPageSize] = useState<number>(25)
  const [tableSort, setTableSort] = useState<SortState<string> | null>(null)

  const handleAnalyticalSort = useCallback(
    (key: string, defaultDir: SortDirection = "desc") => {
      setTableSort((prev) => toggleSortState(prev, key, defaultDir))
      setCurrentPage(1)
    },
    []
  )

  const reportDefinitions = useMemo(
    () => getAnalyticalReportDefinitions(effectiveSegment),
    [effectiveSegment]
  )

  const activeDefinition = useMemo(
    () =>
      activeReportId
        ? reportDefinitions.find((d) => d.id === activeReportId) ?? reportDefinitions[0]
        : null,
    [reportDefinitions, activeReportId]
  )

  const currentDraftKey = useMemo(() => {
    if (!activeReportId) return null
    return buildCacheKey({
      reportId: activeReportId,
      startDate,
      endDate,
      campaignId,
      operatorId,
      channelFilter,
    })
  }, [activeReportId, startDate, endDate, campaignId, operatorId, channelFilter])

  const hasPendingFilterChanges = Boolean(
    activeReportId && currentDraftKey && appliedKey && currentDraftKey !== appliedKey
  )
  const selectedSpanDays = useMemo(
    () => getDateSpanDays(startDate, endDate),
    [startDate, endDate]
  )

  // Load campaigns and operators once for filter dropdowns (tiny tables)
  useEffect(() => {
    const db = createClient()
    Promise.all([
      db.from("distribution_campaigns").select("id, name").order("name"),
      db.from("profiles").select("user_id, full_name, account_role").order("full_name"),
    ])
      .then(([campRes, profRes]) => {
        setCampaigns(
          ((campRes.data ?? []) as any[]).map((c) => ({
            id: c.id,
            name: c.name,
          }))
        )
        setOperators(
          ((profRes.data ?? []) as any[])
            .filter((p) => p.account_role !== "viewer")
            .map((p) => ({
              id: p.user_id,
              name: p.full_name || "Operador",
            }))
        )
      })
      .catch((err) => console.error("[reports] filter options load error:", err))
  }, [])

  const runReportQuery = useCallback(
    async (params: ReportQueryParams, options: { forceRefresh?: boolean } = {}) => {
      const key = buildCacheKey(params)

      if (!options.forceRefresh) {
        const cached = reportCacheRef.current.get(key)
        if (cached) {
          setReportData(cached.data)
          setAppliedKey(key)
          setLastUpdated(cached.updatedAt)
          setErrorMessage(null)
          setCurrentPage(1)
          setLoading(false)
          return
        }
      }

      const seq = ++requestSeqRef.current
      setLoading(true)
      setErrorMessage(null)

      try {
        const db = createClient()
        const res = await generateAnalyticalReport(db, params)
        if (seq !== requestSeqRef.current) return // Discard stale response

        const updatedAt = new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        })
        reportCacheRef.current.set(key, { data: res, updatedAt })
        setCachedReportIds((prev) => {
          if (prev.has(params.reportId)) return prev
          const next = new Set(prev)
          next.add(params.reportId)
          return next
        })
        setReportData(res)
        setAppliedKey(key)
        setLastUpdated(updatedAt)
        setCurrentPage(1)
      } catch (err) {
        if (seq !== requestSeqRef.current) return
        console.error("[reports] analytical query failed:", err)
        setErrorMessage(
          "Não foi possível carregar este relatório agora. Tente reduzir o período ou clique em Atualizar."
        )
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false)
        }
      }
    },
    []
  )

  // Clicking a card in the Catalog opens the report and auto-loads "Hoje" (fast) or instant cache.
  const handleSelectReportFromHub = useCallback(
    (id: AnalyticalReportId) => {
      const today = toLocalYmd(new Date())
      setActivePart("part1_analytical")
      setActiveReportId(id)
      setStartDate(today)
      setEndDate(today)
      setDateLabel("Hoje")
      setCampaignId("all")
      setOperatorId("all")
      setChannelFilter("all")
      setSearchQuery("")
      setTableSort(null)
      void runReportQuery({
        reportId: id,
        startDate: today,
        endDate: today,
        campaignId: "all",
        operatorId: "all",
        channelFilter: "all",
      })
    },
    [runReportQuery]
  )

  const handleQuickSwitchReport = useCallback(
    (nextId: AnalyticalReportId) => {
      setActiveReportId(nextId)
      setSearchQuery("")
      setTableSort(null)
      const nextParams: ReportQueryParams = {
        reportId: nextId,
        startDate,
        endDate,
        campaignId,
        operatorId,
        channelFilter,
      }
      const nextKey = buildCacheKey(nextParams)
      // Instant restore from cache or auto-run for short windows (<= 7d).
      // For long periods (> 7d), let the user confirm via "Gerar Relatório".
      if (reportCacheRef.current.has(nextKey) || selectedSpanDays <= 7) {
        void runReportQuery(nextParams)
      } else {
        setReportData(null)
        setAppliedKey(null)
      }
    },
    [startDate, endDate, campaignId, operatorId, channelFilter, selectedSpanDays, runReportQuery]
  )

  const handleGenerateClick = useCallback(
    (forceRefresh = false) => {
      if (!activeReportId) return
      void runReportQuery(
        {
          reportId: activeReportId,
          startDate,
          endDate,
          campaignId,
          operatorId,
          channelFilter,
        },
        { forceRefresh }
      )
    },
    [activeReportId, startDate, endDate, campaignId, operatorId, channelFilter, runReportQuery]
  )

  // Client-side search + smart column sorting across all cells of the active report
  const filteredRows = useMemo(() => {
    if (!reportData) return []
    const q = searchQuery.trim().toLowerCase()
    const base = !q
      ? [...reportData.rows]
      : reportData.rows.filter((row) =>
          Object.values(row.cells).some((cell) =>
            String(cell?.text ?? "")
              .toLowerCase()
              .includes(q)
          )
        )

    if (!tableSort || !activeDefinition) return base

    const col = activeDefinition.columns.find((c) => c.key === tableSort.key)
    const dir = tableSort.direction === "asc" ? 1 : -1

    base.sort((rowA, rowB) => {
      const valA = extractSortableValue(rowA.cells[tableSort.key], col?.type)
      const valB = extractSortableValue(rowB.cells[tableSort.key], col?.type)
      // Always keep empty ("—") cells at the bottom
      if (valA.empty && valB.empty) return 0
      if (valA.empty) return 1
      if (valB.empty) return -1
      if (valA.num !== null && valB.num !== null) {
        return (valA.num - valB.num) * dir
      }
      return valA.str.localeCompare(valB.str, "pt-BR", { numeric: true }) * dir
    })

    return base
  }, [reportData, searchQuery, tableSort, activeDefinition])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize))
  const paginatedRows = useMemo(() => {
    const startIdx = (currentPage - 1) * pageSize
    return filteredRows.slice(startIdx, startIdx + pageSize)
  }, [filteredRows, currentPage, pageSize])

  const handleExportCsv = () => {
    if (!activeDefinition || !filteredRows.length) return
    const csv = exportAnalyticalReportToCsv(activeDefinition, filteredRows)
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.setAttribute(
      "download",
      `relatorio_${activeDefinition.id}_${startDate}_a_${endDate}.csv`
    )
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  // Group definitions by category for the quick-switcher dropdown inside an open report
  const groupedDefinitions = useMemo(() => {
    const groups: {
      category: string
      categoryLabel: string
      items: typeof reportDefinitions
    }[] = [
      {
        category: "disparos_higienizacao",
        categoryLabel: "Disparos em Massa & Higienização de Base",
        items: [],
      },
      {
        category: "atendimento",
        categoryLabel: isSales
          ? "Atendimento Comercial, Tempos (TME/TMR) & Consultores"
          : "Atendimento, Tempos (TME/TMR) & Operadores",
        items: [],
      },
      {
        category: "canais_tabulacao",
        categoryLabel: isSales
          ? "Canais (Robô / IA / Consultor), Funil & Desfechos"
          : "Canais (Robô / IA / Humano) & Tabulações",
        items: [],
      },
      {
        category: "completo_master",
        categoryLabel: "Relatório Geral Completo 360° (Todas as Opções)",
        items: [],
      },
    ]
    for (const def of reportDefinitions) {
      const grp = groups.find((g) => g.category === def.category)
      if (grp) grp.items.push(def)
    }
    return groups
  }, [reportDefinitions, isSales])

  return (
    <div className="space-y-6">
      {/* ================= TOP HEADER & 2-PART SWITCHER ================= */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isSales
              ? "Central de Relatórios Comerciais"
              : "Central de Relatórios"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {activePart === "part1_analytical" && !activeReportId
              ? "Escolha o relatório desejado para consultar com rapidez e exportar em CSV"
              : isSales
                ? "Auditoria comercial de leads, funil de vendas, tempos (TME/TMR), canais e fechamentos"
                : "Auditoria analítica de disparos, cliques, respostas, tempos (TME/TMR), canais e tabulações"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {crmViewMode === "both" && (
            <div className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setSegmentView("collection")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                  effectiveSegment === "collection"
                    ? "bg-background text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Operações & Cobrança
              </button>
              <button
                type="button"
                onClick={() => setSegmentView("sales")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                  effectiveSegment === "sales"
                    ? "bg-background text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Pipeline & Vendas
              </button>
            </div>
          )}

          {/* 2-Part Switcher */}
          <div className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setActivePart("part1_analytical")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                activePart === "part1_analytical"
                  ? "bg-background text-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-primary" />
              <span>Relatórios Analíticos</span>
            </button>

            <button
              type="button"
              onClick={() => setActivePart("part2_executive")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                activePart === "part2_executive"
                  ? "bg-background text-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <BarChart3 className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Relatórios Gerenciais</span>
            </button>
          </div>
        </div>
      </div>

      {activePart === "part1_analytical" ? (
        !activeReportId || !activeDefinition ? (
          /* ================= ESTADO 1: CATÁLOGO INSTANTÂNEO (0 MS) ================= */
          <ReportsCatalogHub
            definitions={reportDefinitions}
            cachedReportIds={cachedReportIds}
            isSales={isSales}
            onSelectReport={handleSelectReportFromHub}
            onOpenExecutiveBi={() => setActivePart("part2_executive")}
          />
        ) : (
          /* ================= ESTADO 2: VISUALIZADOR DO RELATÓRIO ATIVO ================= */
          <div className="space-y-5">
            {/* Top Navigation Bar back to Catalog */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  requestSeqRef.current++
                  setLoading(false)
                  setActiveReportId(null)
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xs transition-colors hover:bg-muted cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Todos os relatórios</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {lastUpdated && !loading && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    Consultado às {lastUpdated}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleGenerateClick(true)}
                  disabled={loading}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50 cursor-pointer"
                  title="Recarregar do banco de dados"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                  <span>Atualizar</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={loading || filteredRows.length === 0}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span>Exportar CSV</span>
                </button>
              </div>
            </div>

            {/* ON-DEMAND CONTROL BAR (Zero auto-fire on every filter click) */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
              {/* ROW 1: Quick Report Switcher (5 cols) | Date Range (4 cols) | Gerar CTA (3 cols) */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <label
                    htmlFor="analytical-report-select"
                    className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    Modelo de Relatório Analítico
                  </label>
                  <div className="relative">
                    <select
                      id="analytical-report-select"
                      value={activeReportId}
                      onChange={(e) =>
                        handleQuickSwitchReport(e.target.value as AnalyticalReportId)
                      }
                      className="h-9 w-full appearance-none rounded-lg border border-border bg-background pr-8 pl-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted/40 focus:border-primary focus:outline-none cursor-pointer"
                    >
                      {groupedDefinitions.map((grp) => (
                        <optgroup key={grp.category} label={grp.categoryLabel}>
                          {grp.items.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </div>

                <div className="lg:col-span-4">
                  <span className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Período / Data do Relatório
                  </span>
                  <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                    <PopoverTrigger
                      className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/40 cursor-pointer"
                    >
                      <span className="flex min-w-0 items-center gap-2 truncate">
                        <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="font-semibold text-foreground">{dateLabel}</span>
                        <span className="truncate font-mono text-[11px] text-muted-foreground">
                          ({startDate === endDate
                            ? formatYmdBr(startDate)
                            : `${formatYmdBr(startDate)} — ${formatYmdBr(endDate)}`})
                        </span>
                      </span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-auto border border-border bg-card p-3 shadow-xl"
                      align="start"
                    >
                      <MiniCalendarPicker
                        initialStart={startDate ? new Date(`${startDate}T12:00:00`) : null}
                        initialEnd={endDate ? new Date(`${endDate}T12:00:00`) : null}
                        onApply={(start, end, label) => {
                          setStartDate(format(start, "yyyy-MM-dd"))
                          setEndDate(format(end, "yyyy-MM-dd"))
                          setDateLabel(label)
                          setCalendarOpen(false)
                        }}
                        onCancel={() => setCalendarOpen(false)}
                      />
                    </PopoverContent>
                  </Popover>
                </div>

                <div className="lg:col-span-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    <span>Consulta</span>
                    {hasPendingFilterChanges && (
                      <span className="font-medium normal-case text-amber-600 dark:text-amber-400">
                        Filtros alterados
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleGenerateClick(false)}
                    disabled={loading}
                    className={cn(
                      "inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-2xs transition-all hover:opacity-95 disabled:opacity-50 cursor-pointer",
                      hasPendingFilterChanges && "ring-2 ring-primary/35 ring-offset-1 ring-offset-card"
                    )}
                  >
                    {loading ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>Consultando...</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Gerar Relatório</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* ROW 2: Carteira (3 cols) + Operador (2 cols) | Canal (4 cols) | Busca instantânea (3 cols) */}
              <div className="mt-3 grid grid-cols-1 gap-3 border-t border-border/60 pt-3 lg:grid-cols-12">
                <div className="lg:col-span-3">
                  <label
                    htmlFor="report-campaign-filter"
                    className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    {isSales ? "Funil / Equipe" : "Carteira"}
                  </label>
                  <div className="relative">
                    <Briefcase className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <select
                      id="report-campaign-filter"
                      value={campaignId}
                      onChange={(e) => setCampaignId(e.target.value)}
                      className="h-9 w-full appearance-none rounded-lg border border-border bg-background pr-7 pl-8 text-xs font-medium text-foreground transition-colors hover:bg-muted/40 focus:border-primary focus:outline-none cursor-pointer"
                    >
                      <option value="all">
                        {isSales ? "Todos os funis / equipes" : "Todas as carteiras"}
                      </option>
                      {campaigns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </div>

                <div className="lg:col-span-2">
                  <label
                    htmlFor="report-operator-filter"
                    className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    {isSales ? "Consultor" : "Operador"}
                  </label>
                  <div className="relative">
                    <Users className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <select
                      id="report-operator-filter"
                      value={operatorId}
                      onChange={(e) => setOperatorId(e.target.value)}
                      className="h-9 w-full appearance-none rounded-lg border border-border bg-background pr-7 pl-8 text-xs font-medium text-foreground transition-colors hover:bg-muted/40 focus:border-primary focus:outline-none cursor-pointer"
                    >
                      <option value="all">Todos</option>
                      {operators.map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </div>

                <div className="lg:col-span-4">
                  <span className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Canal de Atuação
                  </span>
                  <div className="grid h-9 grid-cols-4 items-center rounded-lg border border-border bg-muted/30 p-0.5 text-xs">
                    {(
                      [
                        { id: "all", label: "Todos" },
                        { id: "human", label: isSales ? "Consultor" : "Humano" },
                        { id: "bot", label: "Robô" },
                        { id: "ai", label: "Agente IA" },
                      ] as const
                    ).map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setChannelFilter(ch.id)}
                        className={cn(
                          "h-full rounded-md font-medium transition-all cursor-pointer",
                          channelFilter === ch.id
                            ? "bg-background text-foreground shadow-2xs font-semibold"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {ch.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-3">
                  <label
                    htmlFor="report-table-search"
                    className="mb-1.5 block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    Busca Instantânea
                  </label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      id="report-table-search"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value)
                        setCurrentPage(1)
                      }}
                      placeholder={
                        isSales
                          ? "Lead, telefone, CPF/CNPJ..."
                          : "Contato, telefone, CPF/CNPJ..."
                      }
                      className="h-9 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Smart Volume Hint for long periods */}
              {(hasPendingFilterChanges || !appliedKey) && selectedSpanDays > 15 && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-200">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Período de <strong>{selectedSpanDays} dias</strong> selecionado (pode conter grande volume de registros). Clique em <strong>Gerar Relatório</strong> quando estiver pronto.
                  </span>
                </div>
              )}
            </div>

            {errorMessage && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleGenerateClick(true)}
                  className="shrink-0 rounded-md border border-rose-500/30 bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted cursor-pointer"
                >
                  Tentar novamente
                </button>
              </div>
            )}

            {/* ACTIVE REPORT SUMMARY KPI STRIP */}
            {reportData && reportData.summary.length > 0 && (
              <div
                className={cn(
                  "grid grid-cols-1 gap-3 sm:grid-cols-2",
                  reportData.summary.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"
                )}
              >
                {reportData.summary.map((item, idx) => (
                  <div
                    key={idx}
                    className={cn(
                      "flex flex-col justify-between rounded-xl border p-4 shadow-2xs transition-opacity",
                      SUMMARY_TONE_CLASSES[item.tone || "default"],
                      loading && "opacity-60"
                    )}
                  >
                    <span className="text-xs font-medium text-muted-foreground">
                      {isSales ? adaptTextToSalesMode(item.label) : item.label}
                    </span>
                    <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                        {loading ? "—" : formatSummaryValue(item.value)}
                      </span>
                      {item.sublabel && !loading && (
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {isSales ? adaptTextToSalesMode(item.sublabel) : item.sublabel}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* ANALYTICAL DATA TABLE CARD */}
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
              {/* Table Header Strip */}
              <div className="flex flex-col gap-2 border-b border-border bg-muted/20 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-foreground">
                      {activeDefinition.label}
                    </h2>
                    <span className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {activeDefinition.categoryLabel}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {activeDefinition.description}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                  <span>
                    Registros:{" "}
                    <strong className="font-semibold tabular-nums text-foreground">
                      {loading ? "..." : filteredRows.length.toLocaleString("pt-BR")}
                    </strong>
                  </span>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value))
                      setCurrentPage(1)
                    }}
                    aria-label="Registros por página"
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground cursor-pointer"
                  >
                    <option value={25}>25 / pág</option>
                    <option value={50}>50 / pág</option>
                    <option value={100}>100 / pág</option>
                  </select>
                </div>
              </div>

              {/* Table Body */}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                      {activeDefinition.columns.map((col) => {
                        const align =
                          col.align === "right"
                            ? "right"
                            : col.align === "center"
                              ? "center"
                              : "left"
                        if (!isAnalyticalColumnSortable(col)) {
                          return (
                            <th
                              key={col.key}
                              className={cn(
                                "whitespace-nowrap px-4 py-3",
                                align === "right"
                                  ? "text-right"
                                  : align === "center"
                                    ? "text-center"
                                    : "text-left"
                              )}
                            >
                              {col.label}
                            </th>
                          )
                        }
                        const defaultDir: SortDirection =
                          col.type === "datetime" ||
                          col.type === "currency" ||
                          col.type === "percent" ||
                          align === "right"
                            ? "desc"
                            : "asc"
                        return (
                          <SortableHeader
                            key={col.key}
                            label={col.label}
                            sortKey={col.key}
                            activeSort={tableSort}
                            onSort={handleAnalyticalSort}
                            defaultDirection={defaultDir}
                            align={align}
                            className="whitespace-nowrap px-4 py-3"
                          />
                        )
                      })}
                      <th className="whitespace-nowrap px-4 py-3 text-right">
                        Auditoria
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {loading ? (
                      Array.from({ length: 6 }).map((_, i) => (
                        <tr key={i} className="animate-pulse">
                          {activeDefinition.columns.map((col) => (
                            <td key={col.key} className="px-4 py-3.5">
                              <div className="h-4 w-24 rounded bg-muted/60" />
                            </td>
                          ))}
                          <td className="px-4 py-3.5 text-right">
                            <div className="ml-auto h-4 w-16 rounded bg-muted/60" />
                          </td>
                        </tr>
                      ))
                    ) : !reportData ? (
                      <tr>
                        <td
                          colSpan={activeDefinition.columns.length + 1}
                          className="px-6 py-12 text-center"
                        >
                          <div className="mx-auto flex max-w-sm flex-col items-center">
                            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                              <Play className="h-4 w-4 fill-current" />
                            </div>
                            <p className="mt-3 text-sm font-semibold text-foreground">
                              Pronto para consultar
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Ajuste os filtros acima se desejar e clique em <strong>Gerar Relatório</strong>.
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : paginatedRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={activeDefinition.columns.length + 1}
                          className="px-6 py-12 text-center"
                        >
                          <div className="mx-auto flex max-w-sm flex-col items-center">
                            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                              <FileText className="h-5 w-5" />
                            </div>
                            <p className="mt-3 text-sm font-semibold text-foreground">
                              Nenhum registro encontrado neste período
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Escolha outro dia ou período no calendário acima e clique em <strong>Gerar Relatório</strong>.
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      paginatedRows.map((row) => (
                        <tr
                          key={row.id}
                          className="transition-colors hover:bg-muted/30"
                        >
                          {activeDefinition.columns.map((col) => {
                            const cell = row.cells[col.key]
                            if (!cell) {
                              return (
                                <td key={col.key} className="px-4 py-3 text-muted-foreground">
                                  —
                                </td>
                              )
                            }

                            return (
                              <td
                                key={col.key}
                                className={cn(
                                  "px-4 py-3 align-middle",
                                  col.align === "right"
                                    ? "text-right"
                                    : col.align === "center"
                                      ? "text-center"
                                      : "text-left",
                                  col.type === "mono" || col.type === "phone" || col.type === "datetime"
                                    ? "font-mono text-[11px] whitespace-nowrap"
                                    : "text-xs",
                                  col.type === "currency" || col.type === "percent"
                                    ? "font-mono font-semibold whitespace-nowrap"
                                    : ""
                                )}
                              >
                                {col.type === "badge" || cell.badgeTone ? (
                                  <div
                                    className={cn(
                                      "inline-flex flex-col gap-0.5",
                                      col.align === "center"
                                        ? "items-center"
                                        : col.align === "right"
                                          ? "items-end"
                                          : "items-start"
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
                                        BADGE_TONE_CLASSES[cell.badgeTone || "neutral"]
                                      )}
                                    >
                                      {cell.text}
                                    </span>
                                    {cell.subtext && (
                                      <span className="font-mono text-[10px] text-muted-foreground whitespace-nowrap">
                                        {cell.subtext}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="line-clamp-2 max-w-[360px] text-foreground">
                                    {cell.text}
                                  </span>
                                )}
                              </td>
                            )
                          })}

                          <td className="whitespace-nowrap px-4 py-3 text-right align-middle">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {row.mediaUrl && (
                                <a
                                  href={row.mediaUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  Anexo
                                </a>
                              )}
                              {row.conversationId ? (
                                <Link
                                  href={`/inbox?c=${row.conversationId}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/20"
                                >
                                  <span>Abrir Conversa</span>
                                  <ExternalLink className="h-3 w-3" />
                                </Link>
                              ) : (
                                <span className="text-[11px] text-muted-foreground">—</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Footer */}
              {!loading && filteredRows.length > 0 && (
                <div className="flex flex-col items-center justify-between gap-3 border-t border-border bg-muted/15 px-4 py-3 text-xs sm:flex-row sm:px-5">
                  <span className="text-muted-foreground">
                    Exibindo{" "}
                    <strong className="tabular-nums text-foreground">
                      {((currentPage - 1) * pageSize + 1).toLocaleString("pt-BR")}
                    </strong>{" "}
                    a{" "}
                    <strong className="tabular-nums text-foreground">
                      {Math.min(currentPage * pageSize, filteredRows.length).toLocaleString("pt-BR")}
                    </strong>{" "}
                    de{" "}
                    <strong className="tabular-nums text-foreground">
                      {filteredRows.length.toLocaleString("pt-BR")}
                    </strong>{" "}
                    registros
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage <= 1}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Anterior
                    </button>
                    <span className="px-2 font-mono text-xs font-semibold text-foreground">
                      Página {currentPage.toLocaleString("pt-BR")} de {totalPages.toLocaleString("pt-BR")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={currentPage >= totalPages}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer"
                    >
                      Próxima
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )
      ) : (
        /* ================= PARTE 2: VISÃO GERENCIAL & ESTRATÉGICA ================= */
        <ExecutiveReportsView
          startDate={startDate}
          endDate={endDate}
          dateLabel={dateLabel}
          onDateChange={(s, e, lbl) => {
            setStartDate(s)
            setEndDate(e)
            setDateLabel(lbl)
          }}
          campaignId={campaignId}
          onCampaignChange={setCampaignId}
          campaigns={campaigns}
          mode={effectiveSegment}
        />
      )}
    </div>
  )
}
