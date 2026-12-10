"use client"

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { useCrmViewMode } from '@/hooks/use-crm-view-mode'
import { formatCurrency } from '@/lib/currency'
import { cn } from '@/lib/utils'
import {
  MessageSquare,
  UserPlus,
  DollarSign,
  Send,
  Users,
  CheckCircle2,
  Clock,
  Zap,
  TrendingUp,
  LayoutDashboard,
  Radio,


  CalendarCheck,
  Activity,
  FileSpreadsheet,
} from 'lucide-react'

import {
  loadActivity,
  loadConversationsSeries,
  loadMetrics,
  loadPipelineDonut,
  loadResponseTime,
} from '@/lib/dashboard/queries'
import {
  loadOperationalDashboardData,
  formatSeconds,
  type OperationalDashboardData,
  type OperationalDateWindow,
} from '@/lib/dashboard/operational-queries'
import {
  endOfLocalDay,
  localDayKey,
  parseLocalYmd,
  startOfLocalDay,
} from '@/lib/dashboard/date-utils'
import type {
  ActivityItem,
  ConversationsSeriesPoint,
  MetricsBundle,
  PipelineDonutData,
  ResponseTimeSummary,
} from '@/lib/dashboard/types'

import { MetricCard } from '@/components/dashboard/metric-card'
import { SkeletonCard } from '@/components/dashboard/skeleton'
import { QuickActions } from '@/components/dashboard/quick-actions'
import { ConversationsChart } from '@/components/dashboard/conversations-chart'
import { PipelineDonut } from '@/components/dashboard/pipeline-donut'
import { ResponseTimeChart } from '@/components/dashboard/response-time-chart'
import { ActivityFeed } from '@/components/dashboard/activity-feed'
import { OperatorsProductivityTable } from '@/components/dashboard/operators-productivity-table'
import { CampaignsProductivityTable } from '@/components/dashboard/campaigns-productivity-table'
import { ChannelBreakdownCard } from '@/components/dashboard/channel-breakdown-card'
import { CpfLossFunnelCard } from '@/components/dashboard/cpf-loss-funnel-card'
import { DashboardFiltersBar, type FilterState } from '@/components/dashboard/dashboard-filters-bar'
import { AttendancesManagementTab } from '@/components/dashboard/attendances-management-tab'
import { LiveMonitorTab } from '@/components/dashboard/live-monitor-tab'
import { MailingPerformanceTab } from '@/components/dashboard/mailing-performance-tab'
import { ScheduledAgreementsTab } from '@/components/dashboard/scheduled-agreements-tab'
import { WhatsAppNumberHealthBar } from '@/components/dashboard/whatsapp-number-health-bar'

import { useTranslations } from 'next-intl'

type RangeDays = 7 | 30 | 90

export default function DashboardPage() {
  const t = useTranslations('Dashboard.page')
  const { defaultCurrency } = useAuth()
  const { crmViewMode } = useCrmViewMode()

  // View Mode: 'operational' (Cobrança, Operadores & Campanhas) or 'pipeline' (Vendas, Leads & Pipeline)
  const [viewMode, setViewMode] = useState<'operational' | 'pipeline'>('operational')

  useEffect(() => {
    if (crmViewMode === 'collection') {
      setViewMode('operational')
    } else if (crmViewMode === 'sales') {
      setViewMode('pipeline')
    }
  }, [crmViewMode])

  const effectiveViewMode: 'operational' | 'pipeline' =
    crmViewMode === 'collection'
      ? 'operational'
      : crmViewMode === 'sales'
      ? 'pipeline'
      : viewMode

  // Operational Sub-tabs: 'overview' | 'attendances' | 'live' | 'mailings' | 'scheduled'
  const [operationalSubTab, setOperationalSubTab] = useState<'overview' | 'attendances' | 'live' | 'mailings' | 'scheduled'>('overview')

  // Global Filters State — always starts on today (current day) across the whole dashboard
  const [filters, setFilters] = useState<FilterState>(() => {
    const todayYmd = localDayKey(new Date())
    return {
      datePreset: 'today',
      dateLabel: 'Hoje',
      startDate: todayYmd,
      endDate: todayYmd,
      campaign: 'all',
      flow: 'all',
      channelType: 'all',
    }
  })
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [lastUpdated, setLastUpdated] = useState('agora')

  // Operational Data State
  const [operationalData, setOperationalData] = useState<OperationalDashboardData | null>(null)
  const [operationalLoading, setOperationalLoading] = useState(true)

  // Pipeline Metrics State
  const [metrics, setMetrics] = useState<MetricsBundle | null>(null)
  const [metricsLoading, setMetricsLoading] = useState(true)

  const [range, setRange] = useState<RangeDays>(7)
  const [series, setSeries] = useState<Record<RangeDays, ConversationsSeriesPoint[] | null>>({
    7: null,
    30: null,
    90: null,
  })
  const [seriesLoading, setSeriesLoading] = useState(true)

  const [pipeline, setPipeline] = useState<PipelineDonutData | null>(null)
  const [pipelineLoading, setPipelineLoading] = useState(true)

  const [responseTime, setResponseTime] = useState<ResponseTimeSummary | null>(null)
  const [responseTimeLoading, setResponseTimeLoading] = useState(true)

  const [activity, setActivity] = useState<ActivityItem[] | null>(null)
  const [activityLoading, setActivityLoading] = useState(true)

  const buildDateWindow = useCallback((f: Pick<FilterState, 'startDate' | 'endDate'>): OperationalDateWindow => {
    const start = f.startDate ? parseLocalYmd(f.startDate) : startOfLocalDay(new Date())
    const end = f.endDate ? endOfLocalDay(parseLocalYmd(f.endDate)) : endOfLocalDay(start)
    return {
      startIso: start.toISOString(),
      endIso: end.toISOString(),
    }
  }, [])

  const loadAll = useCallback((window: OperationalDateWindow) => {
    const db = createClient()

    // 1. Operational data for debt collection & distribution
    void loadOperationalDashboardData(db, window)
      .then((data) => {
        setOperationalData(data)
        const now = new Date()
        setLastUpdated(`${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`)
      })
      .catch((err) => console.error('[dashboard] operational data failed:', err))
      .finally(() => {
        setOperationalLoading(false)
        setIsRefreshing(false)
      })

    // 2. Legacy pipeline & general metrics
    void loadMetrics(db)
      .then((m) => setMetrics(m))
      .catch((err) => console.error('[dashboard] metrics failed:', err))
      .finally(() => setMetricsLoading(false))

    void loadConversationsSeries(db, 7)
      .then((s) => setSeries((prev) => ({ ...prev, 7: s })))
      .catch((err) => console.error('[dashboard] series failed:', err))
      .finally(() => setSeriesLoading(false))

    void loadPipelineDonut(db)
      .then((p) => setPipeline(p))
      .catch((err) => console.error('[dashboard] pipeline failed:', err))
      .finally(() => setPipelineLoading(false))

    void loadResponseTime(db)
      .then((r) => setResponseTime(r))
      .catch((err) => console.error('[dashboard] response time failed:', err))
      .finally(() => setResponseTimeLoading(false))

    void loadActivity(db, 50)
      .then((a) => setActivity(a))
      .catch((err) => console.error('[dashboard] activity failed:', err))
      .finally(() => setActivityLoading(false))
  }, [])

  useEffect(() => {
    const todayYmd = localDayKey(new Date())
    loadAll(buildDateWindow({ startDate: todayYmd, endDate: todayYmd }))
  }, [loadAll, buildDateWindow])

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true)
    loadAll(buildDateWindow(filters))
  }, [filters, loadAll, buildDateWindow])

  const handleFilterChange = (newFilters: FilterState) => {
    const dateChanged =
      newFilters.startDate !== filters.startDate ||
      newFilters.endDate !== filters.endDate ||
      newFilters.datePreset !== filters.datePreset
    setFilters(newFilters)
    if (dateChanged) {
      setOperationalLoading(true)
      loadAll(buildDateWindow(newFilters))
    }
  }

  const handleRangeChange = useCallback(
    (r: RangeDays) => {
      setRange(r)
      if (series[r] !== null) return
      setSeriesLoading(true)
      const db = createClient()
      loadConversationsSeries(db, r)
        .then((s) => setSeries((prev) => ({ ...prev, [r]: s })))
        .catch((err) => console.error('[dashboard] series failed:', err))
        .finally(() => setSeriesLoading(false))
    },
    [series],
  )

  // Dynamic filter application on operational data
  const filteredOperators = useMemo(() => {
    if (!operationalData) return []
    if (filters.campaign === 'all') return operationalData.operators
    return operationalData.operators.filter((op) =>
      op.campaignName?.toLowerCase().includes(filters.campaign.toLowerCase())
    )
  }, [operationalData, filters.campaign])

  const filteredCampaigns = useMemo(() => {
    if (!operationalData) return []
    if (filters.campaign === 'all') return operationalData.campaigns
    return operationalData.campaigns.filter((c) =>
      c.name.toLowerCase().includes(filters.campaign.toLowerCase()) ||
      c.code?.toLowerCase().includes(filters.campaign.toLowerCase())
    )
  }, [operationalData, filters.campaign])

  const filteredMailings = useMemo(() => {
    if (!operationalData) return []
    if (filters.campaign === 'all') return operationalData.mailings
    return operationalData.mailings.filter(
      (m) =>
        m.campaignName.toLowerCase().includes(filters.campaign.toLowerCase()) ||
        m.name.toLowerCase().includes(filters.campaign.toLowerCase())
    )
  }, [operationalData, filters.campaign])

  const filteredLiveQueue = useMemo(() => {
    if (!operationalData) return []
    let items = operationalData.liveQueue
    if (filters.campaign !== 'all') {
      items = items.filter((q) => q.campaignName.toLowerCase().includes(filters.campaign.toLowerCase()))
    }
    if (filters.channelType !== 'all') {
      items = items.filter((q) => q.currentChannel === filters.channelType)
    }
    return items
  }, [operationalData, filters.campaign, filters.channelType])

  const filteredLiveHuman = useMemo(() => {
    if (!operationalData) return []
    if (filters.campaign === 'all') return operationalData.liveHuman
    return operationalData.liveHuman.filter((h) =>
      h.campaignName.toLowerCase().includes(filters.campaign.toLowerCase())
    )
  }, [operationalData, filters.campaign])

  const filteredScheduled = useMemo(() => {
    if (!operationalData) return []
    if (filters.campaign === 'all') return operationalData.scheduled
    return operationalData.scheduled.filter((s) =>
      s.campaignName.toLowerCase().includes(filters.campaign.toLowerCase())
    )
  }, [operationalData, filters.campaign])

  const filteredAttendances = useMemo(() => {
    if (!operationalData) return []
    let items = operationalData.attendances
    if (filters.campaign !== 'all') {
      items = items.filter((a) =>
        a.campaignName.toLowerCase().includes(filters.campaign.toLowerCase())
      )
    }
    if (filters.channelType !== 'all') {
      items = items.filter((a) => a.assignedType === filters.channelType)
    }
    return items
  }, [operationalData, filters.campaign, filters.channelType])

  return (
    <div className="space-y-6">
      {/* Header with View Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {effectiveViewMode === 'operational'
              ? 'Operações & Cobrança'
              : 'Pipeline, Leads & Vendas'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {effectiveViewMode === 'operational'
              ? 'Acompanhamento de filas, atendimento, campanhas e produtividade'
              : 'Gestão comercial de leads, funil de vendas, atendimento e performance de consultores'}
          </p>
        </div>

        {/* View Mode Switcher & Reports Link */}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/reports"
            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/25 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary shadow-2xs transition-colors hover:bg-primary/20"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Relatórios Analíticos
          </Link>

          {crmViewMode === 'both' && (
            <div className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setViewMode('operational')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all cursor-pointer',
                  effectiveViewMode === 'operational'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Operações & Cobrança
              </button>
              <button
                type="button"
                onClick={() => setViewMode('pipeline')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all cursor-pointer',
                  effectiveViewMode === 'pipeline'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Pipeline & Vendas
              </button>
            </div>
          )}
        </div>
      </div>

      {effectiveViewMode === 'operational' ? (
        /* ================= OPERATIONAL & COBRANÇA VIEW ================= */
        <div className="space-y-6">
          <WhatsAppNumberHealthBar />

          <DashboardFiltersBar
            filters={filters}
            onFilterChange={handleFilterChange}
            onRefresh={handleRefresh}
            isRefreshing={isRefreshing}
            lastUpdated={lastUpdated}
            campaigns={(operationalData?.campaigns ?? []).map((c) => ({
              id: c.campaignId,
              name: c.name,
            }))}
          />

          {/* Sub-Abas Operacionais */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div className="inline-flex flex-wrap items-center rounded-lg border border-border bg-muted/30 p-1 text-xs">
              <button
                type="button"
                onClick={() => setOperationalSubTab('overview')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'overview'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Visão Geral
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('attendances')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'attendances'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Atendimentos
                {operationalData && operationalData.attendances.length > 0 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {operationalData.attendances.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('live')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'live'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Tempo Real
                {filteredLiveQueue.length > 0 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {filteredLiveQueue.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('mailings')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'mailings'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Disparos
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('scheduled')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'scheduled'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Agendamentos
                {filteredScheduled.length > 0 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {filteredScheduled.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* CONTEÚDO DA SUB-ABA SELECIONADA */}
          {operationalSubTab === 'overview' && (
            <div className="space-y-6">
              {/* Operational KPI Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {operationalLoading || !operationalData ? (
                  Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
                ) : (
                  <>
                    <MetricCard
                      title="Taxa de Resposta (Inbound)"
                      value={`${operationalData.kpis.responseRate.toFixed(1)}%`}
                      icon={MessageSquare}
                      subtitle={`Período: ${filters.dateLabel}`}
                    />
                    <MetricCard
                      title="Taxa de Acordo s/ Respostas"
                      value={`${operationalData.kpis.agreementRateOnResponses.toFixed(1)}%`}
                      icon={CheckCircle2}
                      subtitle={`Período: ${filters.dateLabel}`}
                    />
                    <MetricCard
                      title="Conversas Ativas & Fila"
                      value={operationalData.kpis.activeConversations.toString()}
                      icon={Users}
                      subtitle={`${operationalData.kpis.queuedConversations} aguardando na fila`}
                    />
                    <MetricCard
                      title="Tempo Médio Atendimento (TMA)"
                      value={formatSeconds(operationalData.kpis.avgTmaSeconds)}
                      icon={Clock}
                      subtitle="Velocidade média de tratativa humana"
                    />
                  </>
                )}
              </div>

              {/* Row 1: Channels (Robô vs IA vs Humano) + CPF Loss Funnel (Onde o CPF está parando) */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                <div className="lg:col-span-2">
                  {operationalData ? (
                    <ChannelBreakdownCard
                      channels={operationalData.channels}
                      loading={operationalLoading}
                    />
                  ) : (
                    <SkeletonCard />
                  )}
                </div>
                <div className="lg:col-span-3">
                  {operationalData ? (
                    <CpfLossFunnelCard
                      stages={operationalData.funnel.stages}
                      insights={operationalData.funnel.insights}
                      loading={operationalLoading}
                    />
                  ) : (
                    <SkeletonCard />
                  )}
                </div>
              </div>

              {/* Row 2: Detalhamento de Produtividade Individual (Visão Global) */}
              <OperatorsProductivityTable
                operators={filteredOperators}
                loading={operationalLoading}
              />

              {/* Row 3: Detalhamento de Produtividade por Assessoria / Campanha */}
              <CampaignsProductivityTable
                campaigns={filteredCampaigns}
                loading={operationalLoading}
              />
            </div>
          )}

          {operationalSubTab === 'attendances' && (
            <AttendancesManagementTab
              attendances={filteredAttendances}
              operators={operationalData?.operators ?? []}
              loading={operationalLoading}
            />
          )}

          {operationalSubTab === 'live' && (
            <LiveMonitorTab
              realtime={operationalData?.realtime ?? {
                operatorsOnline: 0,
                operatorsAvailable: 0,
                operatorsInBreak: 0,
                operatorsDisconnected: 0,
                waitingResponses: 0,
                tmrOperator: '00:00:00',
                tmrClient: '00:00:00',
                tmf: '00:00:00',
                inRobot: 0,
                inQueue: 0,
                inHuman: 0,
                inAi: 0,
              }}
              liveQueue={filteredLiveQueue}
              liveHuman={filteredLiveHuman}
              loading={operationalLoading}
            />
          )}

          {operationalSubTab === 'mailings' && (
            <MailingPerformanceTab
              mailings={filteredMailings}
              loading={operationalLoading}
            />
          )}

          {operationalSubTab === 'scheduled' && (
            <ScheduledAgreementsTab
              scheduled={filteredScheduled}
              loading={operationalLoading}
            />
          )}
        </div>
      ) : (
        /* ================= PIPELINE, LEADS & SALES VIEW ================= */
        <div className="space-y-6">
          <WhatsAppNumberHealthBar />

          <DashboardFiltersBar
            filters={filters}
            onFilterChange={handleFilterChange}
            onRefresh={handleRefresh}
            isRefreshing={isRefreshing}
            lastUpdated={lastUpdated}
            mode="sales"
            campaigns={(operationalData?.campaigns ?? []).map((c) => ({
              id: c.campaignId,
              name: c.name,
            }))}
          />

          {/* Sub-Abas Comerciais (Padrão Executivo LUMA) */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div className="inline-flex flex-wrap items-center rounded-lg border border-border bg-muted/30 p-1 text-xs">
              <button
                type="button"
                onClick={() => setOperationalSubTab('overview')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'overview'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Visão Geral
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('attendances')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'attendances'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Leads & Atendimentos
                {operationalData && operationalData.attendances.length > 0 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {operationalData.attendances.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('live')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'live'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Tempo Real
                {filteredLiveQueue.length > 0 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {filteredLiveQueue.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('mailings')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'mailings'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Campanhas & Disparos
              </button>

              <button
                type="button"
                onClick={() => setOperationalSubTab('scheduled')}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 font-medium transition-all cursor-pointer',
                  operationalSubTab === 'scheduled'
                    ? 'bg-background text-foreground shadow-xs font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Agendamentos & Retornos
                {filteredScheduled.length > 0 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {filteredScheduled.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {operationalSubTab === 'overview' && (
            <div className="space-y-6">
              {/* 4 Executive Commercial KPI Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {operationalLoading || !operationalData ? (
                  Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
                ) : (
                  <>
                    <MetricCard
                      title="Leads & Conversas Ativas"
                      value={operationalData.kpis.activeConversations.toString()}
                      icon={Users}
                      subtitle={`${operationalData.kpis.queuedConversations} aguardando atendimento · +${metrics?.newContactsToday.current ?? 0} novos hoje`}
                    />
                    <MetricCard
                      title="Negócios em Aberto (Pipeline)"
                      value={formatCurrency(metrics?.openDealsValue ?? 0, defaultCurrency)}
                      icon={DollarSign}
                      subtitle={`${metrics?.openDealsCount ?? 0} oportunidades ativas no funil`}
                    />
                    <MetricCard
                      title="Taxa de Fechamento s/ Leads"
                      value={`${operationalData.kpis.agreementRateOnResponses.toFixed(1)}%`}
                      icon={TrendingUp}
                      subtitle={`Taxa de resposta inbound: ${operationalData.kpis.responseRate.toFixed(1)}%`}
                    />
                    <MetricCard
                      title="Tempo Médio Atendimento (TMA)"
                      value={formatSeconds(operationalData.kpis.avgTmaSeconds)}
                      icon={Clock}
                      subtitle="Velocidade média de tratativa comercial"
                    />
                  </>
                )}
              </div>

              {/* Row 1: Canais de Atendimento Comercial + Funil Comercial */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                <div className="lg:col-span-2">
                  {operationalData ? (
                    <ChannelBreakdownCard
                      channels={operationalData.channels}
                      loading={operationalLoading}
                      mode="sales"
                    />
                  ) : (
                    <SkeletonCard />
                  )}
                </div>
                <div className="lg:col-span-3">
                  {operationalData ? (
                    <CpfLossFunnelCard
                      stages={operationalData.funnel.stages}
                      insights={operationalData.funnel.insights}
                      loading={operationalLoading}
                      mode="sales"
                    />
                  ) : (
                    <SkeletonCard />
                  )}
                </div>
              </div>

              {/* Row 2: Evolução de Conversas & Distribuição do Pipeline de Negócios */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                <div className="h-full lg:col-span-3">
                  <ConversationsChart
                    series={series}
                    loading={seriesLoading}
                    range={range}
                    onRangeChange={handleRangeChange}
                  />
                </div>
                <div className="h-full lg:col-span-2">
                  <PipelineDonut
                    data={pipeline}
                    loading={pipelineLoading}
                    currency={defaultCurrency}
                  />
                </div>
              </div>

              {/* Row 3: Produtividade por Consultor / Atendente */}
              <OperatorsProductivityTable
                operators={filteredOperators}
                loading={operationalLoading}
                mode="sales"
              />

              {/* Row 4: Desempenho por Funil / Equipe Comercial */}
              <CampaignsProductivityTable
                campaigns={filteredCampaigns}
                loading={operationalLoading}
                mode="sales"
              />

              {/* Row 5: Tempo de Resposta & Atividades Recentes */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <ResponseTimeChart data={responseTime} loading={responseTimeLoading} />
                <ActivityFeed items={activity} loading={activityLoading} />
              </div>
            </div>
          )}

          {operationalSubTab === 'attendances' && (
            <AttendancesManagementTab
              attendances={filteredAttendances}
              operators={operationalData?.operators ?? []}
              loading={operationalLoading}
              mode="sales"
            />
          )}

          {operationalSubTab === 'live' && (
            <LiveMonitorTab
              realtime={operationalData?.realtime ?? {
                operatorsOnline: 0,
                operatorsAvailable: 0,
                operatorsInBreak: 0,
                operatorsDisconnected: 0,
                waitingResponses: 0,
                tmrOperator: '00:00:00',
                tmrClient: '00:00:00',
                tmf: '00:00:00',
                inRobot: 0,
                inQueue: 0,
                inHuman: 0,
                inAi: 0,
              }}
              liveQueue={filteredLiveQueue}
              liveHuman={filteredLiveHuman}
              loading={operationalLoading}
              mode="sales"
            />
          )}

          {operationalSubTab === 'mailings' && (
            <MailingPerformanceTab
              mailings={filteredMailings}
              loading={operationalLoading}
              mode="sales"
            />
          )}

          {operationalSubTab === 'scheduled' && (
            <ScheduledAgreementsTab
              scheduled={filteredScheduled}
              loading={operationalLoading}
              mode="sales"
            />
          )}
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------

function deltaLabel(delta: number, suffix: string, noChangeLabel: string): string {
  if (delta === 0) return noChangeLabel
  const sign = delta > 0 ? '+' : ''
  return `${sign}${delta.toLocaleString()} ${suffix}`
}
