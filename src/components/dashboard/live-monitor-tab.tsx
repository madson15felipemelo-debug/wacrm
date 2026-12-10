"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  RealtimeCounters,
  LiveQueueItem,
  LiveHumanAttendance,
} from "@/lib/dashboard/operational-queries";
import { formatDurationCompact } from "./attendances-management-tab";
import {
  SortableHeader,
  toggleSortState,
  type SortDirection,
  type SortState,
} from "@/components/ui/sortable-header";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Users,
  Clock,
  MessageSquare,
  Bot,
  UserCheck,
  Send,
  UserX,
  Coffee,
  CheckCircle,
  Workflow,
} from "lucide-react";

interface LiveMonitorTabProps {
  realtime: RealtimeCounters;
  liveQueue: LiveQueueItem[];
  liveHuman: LiveHumanAttendance[];
  loading?: boolean;
  mode?: "collection" | "sales";
}

type QueueSortKey = "sla" | "client" | "campaign" | "stage" | "priority";
type HumanSortKey = "startedAt" | "client" | "campaign" | "agent" | "lastInteraction" | "status" | "sla";

function liveSlaRank(status: "good" | "warning" | "critical", target?: "operator" | "client"): number {
  if (target === "client") return 0;
  return status === "critical" ? 3 : status === "warning" ? 2 : 1;
}

function priorityRank(priority: LiveQueueItem["priority"]): number {
  return priority === "VIP" ? 3 : priority === "Alta" ? 2 : 1;
}

export function LiveMonitorTab({
  realtime,
  liveQueue,
  liveHuman,
  loading = false,
  mode = "collection",
}: LiveMonitorTabProps) {
  const isSales = mode === "sales";
  const router = useRouter();
  const [activeSubView, setActiveSubView] = useState<"queue" | "human">("queue");
  const [queuePage, setQueuePage] = useState(1);
  const [queueSort, setQueueSort] = useState<SortState<QueueSortKey>>({
    key: "sla",
    direction: "desc",
  });
  const [humanSort, setHumanSort] = useState<SortState<HumanSortKey>>({
    key: "sla",
    direction: "desc",
  });

  const handleQueueSort = (key: QueueSortKey, defaultDir: SortDirection = "desc") => {
    setQueueSort((prev) => toggleSortState(prev, key, defaultDir));
    setQueuePage(1);
  };

  const handleHumanSort = (key: HumanSortKey, defaultDir: SortDirection = "desc") => {
    setHumanSort((prev) => toggleSortState(prev, key, defaultDir));
  };

  const sortedQueue = useMemo(() => {
    const dir = queueSort.direction === "asc" ? 1 : -1;
    return [...liveQueue].sort((a, b) => {
      switch (queueSort.key) {
        case "sla": {
          const rankDiff =
            liveSlaRank(a.slaStatus, a.waitingTarget) -
            liveSlaRank(b.slaStatus, b.waitingTarget);
          if (rankDiff !== 0) return rankDiff * dir;
          return (a.waitingSeconds - b.waitingSeconds) * dir;
        }
        case "client":
          return a.clientName.localeCompare(b.clientName, "pt-BR") * dir;
        case "campaign":
          return a.campaignName.localeCompare(b.campaignName, "pt-BR") * dir;
        case "stage":
          return a.currentChannel.localeCompare(b.currentChannel, "pt-BR") * dir;
        case "priority":
          return (priorityRank(a.priority) - priorityRank(b.priority)) * dir;
        default:
          return 0;
      }
    });
  }, [liveQueue, queueSort]);

  const sortedHuman = useMemo(() => {
    const dir = humanSort.direction === "asc" ? 1 : -1;
    return [...liveHuman].sort((a, b) => {
      switch (humanSort.key) {
        case "startedAt":
          return ((a.startedAtMs ?? 0) - (b.startedAtMs ?? 0)) * dir;
        case "client":
          return a.clientName.localeCompare(b.clientName, "pt-BR") * dir;
        case "campaign":
          return a.campaignName.localeCompare(b.campaignName, "pt-BR") * dir;
        case "agent":
          return a.agentName.localeCompare(b.agentName, "pt-BR") * dir;
        case "lastInteraction":
          return ((a.waitingSeconds ?? 0) - (b.waitingSeconds ?? 0)) * dir;
        case "status":
          return a.statusTabulation.localeCompare(b.statusTabulation, "pt-BR") * dir;
        case "sla": {
          const rankDiff =
            liveSlaRank(a.slaStatus, a.waitingTarget) -
            liveSlaRank(b.slaStatus, b.waitingTarget);
          if (rankDiff !== 0) return rankDiff * dir;
          return ((a.waitingSeconds ?? 0) - (b.waitingSeconds ?? 0)) * dir;
        }
        default:
          return 0;
      }
    });
  }, [liveHuman, humanSort]);

  const QUEUE_PAGE_SIZE = 50;
  const totalQueuePages = Math.max(1, Math.ceil(sortedQueue.length / QUEUE_PAGE_SIZE));
  const safeQueuePage = Math.min(queuePage, totalQueuePages);
  const visibleQueue = sortedQueue.slice(
    (safeQueuePage - 1) * QUEUE_PAGE_SIZE,
    safeQueuePage * QUEUE_PAGE_SIZE,
  );

  const getSlaWaitBadge = (
    status: "good" | "warning" | "critical",
    waitingSeconds: number,
    waitingTarget?: "operator" | "client",
  ) => {
    const duration = formatDurationCompact(Math.round(waitingSeconds / 60));
    if (waitingTarget === "client") {
      return (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-muted/50 px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
          <span>Sem retorno</span>
          <span className="opacity-45">·</span>
          <span className="font-semibold text-foreground/80">{duration}</span>
        </span>
      );
    }
    switch (status) {
      case "good":
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span>No prazo</span>
            <span className="opacity-45">·</span>
            <span className="font-semibold">{duration}</span>
          </span>
        );
      case "warning":
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-600 dark:text-amber-400">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            <span>Alerta</span>
            <span className="opacity-45">·</span>
            <span className="font-semibold">{duration}</span>
          </span>
        );
      case "critical":
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-rose-500/20 bg-rose-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            <span>Crítico</span>
            <span className="opacity-45">·</span>
            <span className="font-semibold">{duration}</span>
          </span>
        );
    }
  };

  const getSlaBadge = (
    status: "good" | "warning" | "critical",
    waitingTarget?: "operator" | "client",
  ) => {
    if (waitingTarget === "client") {
      return (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground font-medium text-[11px]">
          <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
          Sem retorno
        </span>
      );
    }
    switch (status) {
      case "good":
        return (
          <span className="inline-flex items-center gap-1.5 text-emerald-500 font-medium text-[11px]">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            No prazo
          </span>
        );
      case "warning":
        return (
          <span className="inline-flex items-center gap-1.5 text-amber-500 font-medium text-[11px]">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            Alerta
          </span>
        );
      case "critical":
        return (
          <span className="inline-flex items-center gap-1.5 text-rose-500 font-medium text-[11px]">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            Crítico
          </span>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Contadores em Tempo Real */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Online</span>
            <Users className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <p className="mt-2 text-xl font-semibold font-mono text-foreground">{realtime.operatorsOnline}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Logados</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Disponíveis</span>
            <CheckCircle className="h-3.5 w-3.5 text-sky-500" />
          </div>
          <p className="mt-2 text-xl font-semibold font-mono text-foreground">{realtime.operatorsAvailable}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Com vaga</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Em Pausa</span>
            <Coffee className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <p className="mt-2 text-xl font-semibold font-mono text-foreground">{realtime.operatorsInBreak}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Intervalo</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Offline</span>
            <UserX className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <p className="mt-2 text-xl font-semibold font-mono text-muted-foreground">{realtime.operatorsDisconnected}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Desconectados</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Em Espera</span>
            <Clock className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <p className="mt-2 text-xl font-semibold font-mono text-foreground">{realtime.waitingResponses}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Sem resposta</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">TMR Equipe</span>
            <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <p className="mt-2 text-lg font-semibold font-mono text-foreground">{realtime.tmrOperator}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Resp. operador</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">TMR Cliente</span>
            <Send className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <p className="mt-2 text-lg font-semibold font-mono text-foreground">{realtime.tmrClient}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Resp. cliente</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">TMF</span>
            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <p className="mt-2 text-lg font-semibold font-mono text-foreground">{realtime.tmf}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">Finalização</p>
        </div>
      </div>

      {/* 2. Volume por Canal Atual */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Workflow className="h-4 w-4 text-sky-500" />
              {isSales ? "Qualificação" : "Triagem"}
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold font-mono text-foreground">{realtime.inRobot}</span>
            <span className="text-[11px] text-muted-foreground">
              {isSales ? "Recepção de leads" : "Coleta de CPF"}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Clock className="h-4 w-4 text-amber-500" />
              Fila de Espera
            </span>
            <button
              type="button"
              onClick={() => setActiveSubView("queue")}
              className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
            >
              Ver fila
            </button>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold font-mono text-foreground">{realtime.inQueue}</span>
            <span className="text-[11px] text-muted-foreground">Aguardando atribuição</span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <UserCheck className="h-4 w-4 text-emerald-500" />
              Atendimento Humano
            </span>
            <button
              type="button"
              onClick={() => setActiveSubView("human")}
              className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
            >
              Ver ativos
            </button>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold font-mono text-foreground">{realtime.inHuman}</span>
            <span className="text-[11px] text-muted-foreground">Em negociação</span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Bot className="h-4 w-4 text-primary" />
              Atendimento Automático
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold font-mono text-foreground">{realtime.inAi}</span>
            <span className="text-[11px] text-muted-foreground">Sem transbordo</span>
          </div>
        </div>
      </div>

      {/* 3. Tabelas de Fila e Atendimento */}
      <Card className="border border-border shadow-xs">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-sm font-semibold text-foreground">
                {isSales
                  ? "Acompanhamento de Fila e Consultores"
                  : "Acompanhamento de Fila e Operadores"}
              </CardTitle>
              <CardDescription className="text-xs">
                {isSales
                  ? "Leads aguardando atendimento e negociações comerciais em andamento"
                  : "Conversas aguardando distribuição e negociações em andamento"}
              </CardDescription>
            </div>

            <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveSubView("queue")}
                className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeSubView === "queue"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Fila de Espera ({liveQueue.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveSubView("human")}
                className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeSubView === "human"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Atendimento Humano ({liveHuman.length})
              </button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {activeSubView === "queue" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <SortableHeader
                      label="SLA / Espera"
                      sortKey="sla"
                      activeSort={queueSort}
                      onSort={handleQueueSort}
                      defaultDirection="desc"
                      className="py-2.5 pl-6 pr-3"
                    />
                    <SortableHeader
                      label={isSales ? "Lead / Cliente" : "Cliente"}
                      sortKey="client"
                      activeSort={queueSort}
                      onSort={handleQueueSort}
                      defaultDirection="asc"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label={isSales ? "Funil / Equipe" : "Carteira"}
                      sortKey="campaign"
                      activeSort={queueSort}
                      onSort={handleQueueSort}
                      defaultDirection="asc"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label="Etapa"
                      sortKey="stage"
                      activeSort={queueSort}
                      onSort={handleQueueSort}
                      defaultDirection="asc"
                      align="center"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label="Prioridade"
                      sortKey="priority"
                      activeSort={queueSort}
                      onSort={handleQueueSort}
                      defaultDirection="desc"
                      align="center"
                      className="px-3 py-2.5"
                    />
                    <th className="py-2.5 pl-3 pr-6 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-muted-foreground">
                        Carregando fila...
                      </td>
                    </tr>
                  ) : liveQueue.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-muted-foreground">
                        Nenhuma conversa aguardando na fila no momento.
                      </td>
                    </tr>
                  ) : (
                    visibleQueue.map((item) => (
                      <tr key={item.id} className="transition-colors hover:bg-muted/30">
                        <td className="py-3 pl-6 pr-3">
                          {getSlaWaitBadge(item.slaStatus, item.waitingSeconds, item.waitingTarget)}
                        </td>

                        <td className="px-3 py-3">
                          <div>
                            <p className="font-medium text-foreground">{item.clientName}</p>
                            <div className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                              {item.cpf && (
                                <>
                                  <span>{item.cpf}</span>
                                  <span>·</span>
                                </>
                              )}
                              <span>{item.contactPhone}</span>
                            </div>
                          </div>
                        </td>

                        <td className="px-3 py-3 font-medium text-foreground">
                          {item.campaignName}
                        </td>

                        <td className="px-3 py-3 text-center">
                          <Badge variant="outline" className="text-[10px] font-mono text-muted-foreground">
                            {item.currentChannel === "queue"
                              ? "Fila"
                              : item.currentChannel === "robot"
                              ? "Triagem"
                              : "Automático"}
                          </Badge>
                        </td>

                        <td className="px-3 py-3 text-center">
                          <Badge variant="secondary" className="text-[10px] font-normal">
                            {item.priority}
                          </Badge>
                        </td>

                        <td className="py-3 pl-3 pr-6 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => router.push(`/inbox?c=${item.conversationId || item.id}`)}
                            className="h-7 text-xs cursor-pointer"
                          >
                            Assumir
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              {liveQueue.length > QUEUE_PAGE_SIZE && (
                <div className="flex items-center justify-between border-t border-border/60 px-6 py-3 text-xs text-muted-foreground">
                  <span className="font-mono">
                    Exibindo {(safeQueuePage - 1) * QUEUE_PAGE_SIZE + 1}–{Math.min(safeQueuePage * QUEUE_PAGE_SIZE, liveQueue.length)} de {liveQueue.length}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={safeQueuePage <= 1}
                      onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                      className="h-7 px-2.5 text-xs cursor-pointer"
                    >
                      Anterior
                    </Button>
                    <span className="font-mono text-[11px]">
                      {safeQueuePage} / {totalQueuePages}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={safeQueuePage >= totalQueuePages}
                      onClick={() => setQueuePage((p) => Math.min(totalQueuePages, p + 1))}
                      className="h-7 px-2.5 text-xs cursor-pointer"
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <SortableHeader
                      label="Início"
                      sortKey="startedAt"
                      activeSort={humanSort}
                      onSort={handleHumanSort}
                      defaultDirection="desc"
                      className="py-2.5 pl-6 pr-3"
                    />
                    <SortableHeader
                      label={isSales ? "Lead / Cliente" : "Cliente"}
                      sortKey="client"
                      activeSort={humanSort}
                      onSort={handleHumanSort}
                      defaultDirection="asc"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label={isSales ? "Funil / Equipe" : "Carteira"}
                      sortKey="campaign"
                      activeSort={humanSort}
                      onSort={handleHumanSort}
                      defaultDirection="asc"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label={isSales ? "Consultor" : "Operador"}
                      sortKey="agent"
                      activeSort={humanSort}
                      onSort={handleHumanSort}
                      defaultDirection="asc"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label="Última Interação"
                      sortKey="lastInteraction"
                      activeSort={humanSort}
                      onSort={handleHumanSort}
                      defaultDirection="desc"
                      align="center"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label="Status"
                      sortKey="status"
                      activeSort={humanSort}
                      onSort={handleHumanSort}
                      defaultDirection="asc"
                      className="px-3 py-2.5"
                    />
                    <SortableHeader
                      label="SLA"
                      sortKey="sla"
                      activeSort={humanSort}
                      onSort={handleHumanSort}
                      defaultDirection="desc"
                      className="px-3 py-2.5"
                    />
                    <th className="py-2.5 pl-3 pr-6 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-xs text-muted-foreground">
                        Carregando atendimentos...
                      </td>
                    </tr>
                  ) : sortedHuman.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-xs text-muted-foreground">
                        Nenhum atendimento humano em andamento no momento.
                      </td>
                    </tr>
                  ) : (
                    sortedHuman.map((att) => (
                      <tr key={att.id} className="transition-colors hover:bg-muted/30">
                        <td className="py-3 pl-6 pr-3 whitespace-nowrap font-mono font-medium text-foreground">
                          {att.startedAt}
                        </td>

                        <td className="px-3 py-3 font-medium text-foreground">
                          {att.clientName}
                          <p className="text-[10px] font-mono text-muted-foreground">{att.contactPhone}</p>
                        </td>

                        <td className="px-3 py-3 font-medium text-foreground">{att.campaignName}</td>

                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <Avatar className="h-6 w-6">
                              {att.agentAvatar && <AvatarImage src={att.agentAvatar} />}
                              <AvatarFallback className="text-[10px] bg-muted text-foreground font-semibold">
                                {att.agentInitials}
                              </AvatarFallback>
                            </Avatar>
                            <span className="font-medium text-foreground">{att.agentName}</span>
                          </div>
                        </td>

                        <td className="px-3 py-3 text-center">
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {att.lastInteraction === "client" ? "Cliente " : "Operador "}
                            ({att.lastMessageTime})
                          </span>
                        </td>

                        <td className="px-3 py-3">
                          <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
                            {att.statusTabulation}
                          </Badge>
                        </td>

                        <td className="px-3 py-3">{getSlaBadge(att.slaStatus, att.waitingTarget)}</td>

                        <td className="py-3 pl-3 pr-6 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => router.push(`/inbox?c=${att.conversationId || att.id}`)}
                            className="h-7 text-xs text-primary cursor-pointer"
                          >
                            Abrir
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
