"use client"

import { useMemo, useState } from "react"
import { cn } from "@/lib/utils"
import type {
  AnalyticalReportDefinition,
  AnalyticalReportId,
} from "@/lib/reports/analytical-reports"
import {
  ArrowRight,
  BarChart3,
  Bot,
  CalendarClock,
  Clock,
  FileSpreadsheet,
  GitFork,
  Layers,
  MessageSquareText,
  Radio,
  Search,
  ShieldAlert,
  Sparkles,
  Tag,
  Timer,
  TrendingDown,
  Zap,
  type LucideIcon,
} from "lucide-react"

interface ReportsCatalogHubProps {
  definitions: AnalyticalReportDefinition[]
  cachedReportIds: Set<string>
  isSales: boolean
  onSelectReport: (id: AnalyticalReportId) => void
  onOpenExecutiveBi: () => void
}

const REPORT_ICONS: Record<AnalyticalReportId, LucideIcon> = {
  disparos_analitico: Radio,
  lotes_disparos_periodo: Layers,
  higienizacao_bloqueios_falhas: ShieldAlert,
  rastreamento_abandono: TrendingDown,
  atendimentos_detalhado: MessageSquareText,
  tempos_sla_operador: Clock,
  auditoria_distribuicao_filas: GitFork,
  janela_24h_meta: Timer,
  atuacao_robo_ia_humano: Bot,
  tabulacoes_desfechos: Tag,
  retornos_agendamentos: CalendarClock,
  relatorio_completo_detalhado: Sparkles,
}

const REPORT_HIGHLIGHTS: Partial<Record<AnalyticalReportId, string[]>> = {
  disparos_analitico: ["CPF / CNPJ", "Cliques na URL", "1ª Resposta", "Status Meta"],
  lotes_disparos_periodo: ["Taxa de Entrega", "Respostas", "Falhas"],
  higienizacao_bloqueios_falhas: ["Opt-outs", "Erros Meta", "Terceiros"],
  rastreamento_abandono: ["Onde Parou", "Gatilho da Msg", "Resgate 24h", "CPF / CNPJ"],
  atendimentos_detalhado: ["TME & TMR", "TMA", "Tabulação"],
  tempos_sla_operador: ["SLA <5m", "Produção", "Acordos"],
  auditoria_distribuicao_filas: ["Triagem CPF", "Estratégia", "Filas"],
  janela_24h_meta: ["Tempo Livre", "Quem Aguarda"],
  atuacao_robo_ia_humano: ["Fluxos", "Agente IA", "Transbordo"],
  tabulacoes_desfechos: ["Tags", "Funil", "Notas"],
  retornos_agendamentos: ["No Prazo", "Atrasados", "Concluídos"],
  relatorio_completo_detalhado: ["40 colunas", "Auditoria 360°", "Exportação Master"],
}

export function ReportsCatalogHub({
  definitions,
  cachedReportIds,
  isSales,
  onSelectReport,
  onOpenExecutiveBi,
}: ReportsCatalogHubProps) {
  const [catalogSearch, setCatalogSearch] = useState("")

  const featured = useMemo(
    () => definitions.find((d) => d.id === "disparos_analitico") ?? definitions[0],
    [definitions]
  )

  const filteredDefs = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    if (!q) return definitions
    return definitions.filter(
      (d) =>
        d.label.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.categoryLabel.toLowerCase().includes(q) ||
        (REPORT_HIGHLIGHTS[d.id] ?? []).some((tag) => tag.toLowerCase().includes(q))
    )
  }, [definitions, catalogSearch])

  const sections = useMemo(() => {
    const order: Array<{
      category: AnalyticalReportDefinition["category"]
      title: string
      subtitle: string
    }> = [
      {
        category: "disparos_higienizacao",
        title: "Disparos em Massa & Higienização",
        subtitle: "Rastreamento destinatário a destinatário, cliques, respostas, lotes e bloqueios",
      },
      {
        category: "atendimento",
        title: isSales
          ? "Atendimento Comercial, Tempos & Consultores"
          : "Atendimento, Tempos (TME/TMR) & Operadores",
        subtitle: "Velocidade de resposta, SLA, distribuição de filas e janela 24h Meta",
      },
      {
        category: "canais_tabulacao",
        title: isSales
          ? "Canais (Robô / IA / Consultor) & Desfechos"
          : "Canais (Robô / IA / Humano) & Tabulações",
        subtitle: "Jornada automatizada, etiquetas, funil e agendamentos de retorno",
      },
      {
        category: "completo_master",
        title: "Visão Consolidada 360°",
        subtitle: "Base unificada com todas as colunas do CRM para auditoria completa",
      },
    ]

    return order
      .map((sec) => ({
        ...sec,
        items: filteredDefs.filter((d) => d.category === sec.category),
      }))
      .filter((sec) => sec.items.length > 0)
  }, [filteredDefs, isSales])

  const isSearching = catalogSearch.trim().length > 0

  return (
    <div className="space-y-6">
      {/* Top Fast Search + Instant Info Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            placeholder="Buscar relatório... (ex: abandono, disparos, CPF, SLA, cliques)"
            className="h-9 w-full rounded-lg border border-border bg-background pr-3 pl-9 text-xs text-foreground placeholder:text-muted-foreground transition-colors focus:border-primary focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 font-medium text-emerald-700 dark:text-emerald-300">
            <Zap className="h-3 w-3" />
            Abre em Hoje (consulta rápida)
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 font-medium">
            <FileSpreadsheet className="h-3 w-3 text-primary" />
            {definitions.length} modelos · Exportação CSV completa
          </span>
        </div>
      </div>

      {/* Featured Quick-Launch Row (Only when not searching) */}
      {!isSearching && featured && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Primary Featured Report: Envios Analíticos de Disparos */}
          <button
            type="button"
            onClick={() => onSelectReport(featured.id)}
            className="luma-surface luma-surface-hover group relative flex flex-col justify-between overflow-hidden rounded-xl border border-primary/25 p-5 text-left transition-all hover:border-primary/50 lg:col-span-2 cursor-pointer"
          >
            <div
              aria-hidden
              className="luma-wash pointer-events-none absolute -top-16 -right-16 h-40 w-40 opacity-80"
            />
            <div className="relative">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-primary uppercase">
                  <Radio className="h-3 w-3" />
                  Mais utilizado
                </span>
                {cachedReportIds.has(featured.id) && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Em cache
                  </span>
                )}
              </div>

              <h2 className="mt-3 text-base font-bold tracking-tight text-foreground group-hover:text-primary transition-colors">
                {featured.label}
              </h2>
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                {featured.description}
              </p>
            </div>

            <div className="relative mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(REPORT_HIGHLIGHTS[featured.id] ?? []).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md border border-border bg-muted/50 px-2 py-0.5 text-[10.5px] font-medium text-foreground/80"
                  >
                    {tag}
                  </span>
                ))}
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground shadow-2xs transition-transform group-hover:translate-x-0.5">
                Abrir (Hoje)
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </div>
          </button>

          {/* Secondary Quick-Launch: Executive BI */}
          <button
            type="button"
            onClick={onOpenExecutiveBi}
            className="luma-surface luma-surface-hover group relative flex flex-col justify-between overflow-hidden rounded-xl border border-border p-5 text-left transition-all hover:border-primary/40 cursor-pointer"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/15 transition-transform duration-300 group-hover:scale-105">
                  <BarChart3 className="h-4.5 w-4.5" />
                </span>
                <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  BI Executivo
                </span>
              </div>

              <h2 className="mt-3 text-base font-bold tracking-tight text-foreground group-hover:text-primary transition-colors">
                Relatórios Gerenciais (BI)
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                Fechamento executivo com série diária, funil de conversão, correlação TMR × abandono, eficiência por canal e matriz de tabulações.
              </p>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3.5 text-xs font-semibold text-primary">
              <span>Abrir painel gerencial</span>
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </div>
          </button>
        </div>
      )}

      {/* Categorized Catalog Grid */}
      {sections.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <p className="text-sm font-semibold text-foreground">
            Nenhum modelo encontrado para &ldquo;{catalogSearch}&rdquo;
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Tente termos como disparos, CPF, SLA, robô, tabulação ou agendamentos.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => (
            <div key={section.category} className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold tracking-tight text-foreground">
                    {section.title}
                  </h3>
                  <p className="text-xs text-muted-foreground">{section.subtitle}</p>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {section.items.length} {section.items.length === 1 ? "modelo" : "modelos"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                {section.items.map((def) => {
                  const Icon = REPORT_ICONS[def.id] ?? FileSpreadsheet
                  const tags = REPORT_HIGHLIGHTS[def.id] ?? []
                  const isCached = cachedReportIds.has(def.id)

                  return (
                    <button
                      key={def.id}
                      type="button"
                      onClick={() => onSelectReport(def.id)}
                      className={cn(
                        "group flex flex-col justify-between rounded-xl border border-border bg-card p-4 text-left shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md cursor-pointer"
                      )}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/15 transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                            <Icon className="h-4 w-4" />
                          </span>
                          {isCached ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              Instantâneo
                            </span>
                          ) : (
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {def.columns.length} cols
                            </span>
                          )}
                        </div>

                        <h4 className="mt-3 text-[13.5px] leading-snug font-semibold text-foreground group-hover:text-primary transition-colors">
                          {def.label}
                        </h4>
                        <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                          {def.description}
                        </p>
                      </div>

                      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border/50 pt-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-primary opacity-80 transition-all group-hover:translate-x-0.5 group-hover:opacity-100">
                          Abrir
                          <ArrowRight className="h-3 w-3" />
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
