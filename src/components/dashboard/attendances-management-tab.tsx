"use client";

import { useState, useMemo, useEffect } from "react";
import { useRouter } from "next/navigation";
import type { AttendanceDetailRow, OperatorProductivityRow } from "@/lib/dashboard/operational-queries";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  MessageSquare,
  Search,
  Clock,
  AlertCircle,
  CheckCircle2,
  ArrowUpDown,
  User,
  Bot,
  ChevronRight,
  ArrowRightLeft,
  ShieldCheck,
  Workflow,
  Check,
  X,
} from "lucide-react";
import {
  SortableHeader,
  toggleSortState,
  type SortDirection,
  type SortState,
} from "@/components/ui/sortable-header";
import { cn } from "@/lib/utils";

interface AttendancesManagementTabProps {
  attendances: AttendanceDetailRow[];
  operators?: OperatorProductivityRow[];
  loading?: boolean;
  mode?: "collection" | "sales";
}

type SortOption =
  | "sla_critical"
  | "waiting_desc"
  | "last_interaction_desc"
  | "duration_desc"
  | "client_asc";
type AttendanceSortKey =
  | "lastMessage"
  | "client"
  | "campaign"
  | "operator"
  | "stage"
  | "sla"
  | "duration";
type SlaFilter = "all" | "critical" | "warning" | "good";
type WaitingFilter = "all" | "operator" | "client";

function slaUrgencyScore(row: AttendanceDetailRow): number {
  if (row.waitingTarget !== "operator") return 0;
  return row.slaStatus === "critical" ? 3 : row.slaStatus === "warning" ? 2 : 1;
}

const TRANSFER_REASONS = [
  "SLA excedido",
  "Operador em pausa",
  "Escalonamento / Supervisor",
  "Solicitação do cliente",
  "Balanceamento de fila",
  "Outro motivo",
];

/**
 * Normaliza o nome da carteira para comparação rígida anti-vazamento entre carteiras
 */
export function normalizeCampaignName(name?: string | null): string {
  if (!name) return "";
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

/**
 * Trava de segurança anti-erro: verifica se operador pertence estritamente à mesma campanha
 */
export function isSameCampaign(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const cleanA = normalizeCampaignName(a);
  const cleanB = normalizeCampaignName(b);
  if (cleanA === cleanB) return true;

  const stripPrefix = (s: string) => s.replace(/^(assessoria|campanha|cobranca)/, "");
  const strippedA = stripPrefix(cleanA);
  const strippedB = stripPrefix(cleanB);
  return strippedA === strippedB && strippedA.length > 2;
}

/**
 * Formata minutos de espera/duração de forma compacta e legível:
 * < 1m → "agora" | < 60m → "45m" | < 24h → "5h 12m" | >= 24h → "1d 6h"
 */
export function formatDurationCompact(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes || 0));
  if (mins === 0) return "agora";
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) {
    const h = Math.floor(mins / 60);
    const remM = mins % 60;
    return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
  }
  const d = Math.floor(mins / 1440);
  const remH = Math.floor((mins % 1440) / 60);
  return remH > 0 ? `${d}d ${remH}h` : `${d}d`;
}

export function AttendancesManagementTab({
  attendances: initialAttendances,
  operators = [],
  loading = false,
  mode = "collection",
}: AttendancesManagementTabProps) {
  const isSales = mode === "sales";
  const router = useRouter();
  const [attendancesList, setAttendancesList] = useState<AttendanceDetailRow[]>(initialAttendances);

  useEffect(() => {
    setAttendancesList(initialAttendances);
  }, [initialAttendances]);

  const [search, setSearch] = useState("");
  const [tableSort, setTableSort] = useState<SortState<AttendanceSortKey>>({
    key: "sla",
    direction: "desc",
  });
  const [slaFilter, setSlaFilter] = useState<SlaFilter>("all");
  const [portfolioFilter, setPortfolioFilter] = useState("all");
  const [waitingFilter, setWaitingFilter] = useState<WaitingFilter>("all");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  const sortDropdownValue: SortOption | "custom" =
    tableSort.key === "sla" && tableSort.direction === "desc"
      ? "sla_critical"
      : tableSort.key === "lastMessage" && tableSort.direction === "desc"
        ? "last_interaction_desc"
        : tableSort.key === "duration" && tableSort.direction === "desc"
          ? "duration_desc"
          : tableSort.key === "client" && tableSort.direction === "asc"
            ? "client_asc"
            : "custom";

  const handlePresetSortChange = (preset: SortOption) => {
    switch (preset) {
      case "sla_critical":
        setTableSort({ key: "sla", direction: "desc" });
        break;
      case "waiting_desc":
        setTableSort({ key: "sla", direction: "desc" });
        break;
      case "last_interaction_desc":
        setTableSort({ key: "lastMessage", direction: "desc" });
        break;
      case "duration_desc":
        setTableSort({ key: "duration", direction: "desc" });
        break;
      case "client_asc":
        setTableSort({ key: "client", direction: "asc" });
        break;
    }
  };

  const handleHeaderSort = (key: AttendanceSortKey, defaultDir: SortDirection = "desc") => {
    setTableSort((prev) => toggleSortState(prev, key, defaultDir));
  };

  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [transferItem, setTransferItem] = useState<AttendanceDetailRow | null>(null);
  const [selectedTargetId, setSelectedTargetId] = useState<string>("queue");
  const [transferReason, setTransferReason] = useState<string>(TRANSFER_REASONS[0]);
  const [transferNote, setTransferNote] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successFeedback, setSuccessFeedback] = useState<string | null>(null);

  const portfolios = useMemo(() => {
    const set = new Set<string>();
    attendancesList.forEach((a) => set.add(a.campaignName));
    return Array.from(set).sort();
  }, [attendancesList]);

  const processed = useMemo(() => {
    let result = [...attendancesList];

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(
        (a) =>
          a.clientName.toLowerCase().includes(q) ||
          (a.cpf && a.cpf.toLowerCase().includes(q)) ||
          a.phone.includes(q) ||
          (a.operatorName && a.operatorName.toLowerCase().includes(q)) ||
          a.campaignName.toLowerCase().includes(q)
      );
    }

    if (slaFilter !== "all") {
      result = result.filter(
        (a) => a.waitingTarget === "operator" && a.slaStatus === slaFilter,
      );
    }

    if (portfolioFilter !== "all") {
      result = result.filter((a) => a.campaignName === portfolioFilter);
    }

    if (waitingFilter !== "all") {
      result = result.filter((a) => a.waitingTarget === waitingFilter);
    }

    result.sort((a, b) => {
      const dir = tableSort.direction === "asc" ? 1 : -1;
      switch (tableSort.key) {
        case "lastMessage": {
          const tsA = a.lastMessageTimestampMs ?? 0;
          const tsB = b.lastMessageTimestampMs ?? 0;
          return (tsA - tsB) * dir;
        }
        case "client":
          return a.clientName.localeCompare(b.clientName, "pt-BR") * dir;
        case "campaign":
          return a.campaignName.localeCompare(b.campaignName, "pt-BR") * dir;
        case "operator":
          return (a.operatorName || "").localeCompare(b.operatorName || "", "pt-BR") * dir;
        case "stage":
          return (
            a.negotiationStatusLabel.localeCompare(b.negotiationStatusLabel, "pt-BR") * dir
          );
        case "sla": {
          const scoreDiff = slaUrgencyScore(a) - slaUrgencyScore(b);
          if (scoreDiff !== 0) return scoreDiff * dir;
          return (a.waitingMinutes - b.waitingMinutes) * dir;
        }
        case "duration":
          return (a.totalDurationMinutes - b.totalDurationMinutes) * dir;
        default:
          return 0;
      }
    });

    return result;
  }, [attendancesList, search, tableSort, slaFilter, portfolioFilter, waitingFilter]);

  const totalPages = Math.max(1, Math.ceil(processed.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRows = useMemo(() => {
    const startIdx = (safePage - 1) * PAGE_SIZE;
    return processed.slice(startIdx, startIdx + PAGE_SIZE);
  }, [processed, safePage]);

  useEffect(() => {
    setPage(1);
  }, [search, tableSort, slaFilter, portfolioFilter, waitingFilter, attendancesList.length]);

  const stats = useMemo(() => {
    const total = attendancesList.length;
    const operatorPending = attendancesList.filter((a) => a.waitingTarget === "operator");
    const critical = operatorPending.filter((a) => a.slaStatus === "critical").length;
    const waitingOperator = operatorPending.length;
    const waitingClient = attendancesList.filter((a) => a.waitingTarget === "client").length;
    const maxWaitMinutes = Math.max(...operatorPending.map((a) => a.waitingMinutes), 0);

    return {
      total,
      critical,
      waitingOperator,
      waitingClient,
      maxWaitMinutes,
    };
  }, [attendancesList]);

  const eligibleOperators = useMemo(() => {
    if (!transferItem || !operators || operators.length === 0) return [];
    const hasSpecificPortfolio =
      transferItem.campaignName && transferItem.campaignName !== "Sem carteira";
    return operators.filter((op) => {
      const sameCamp = hasSpecificPortfolio
        ? isSameCampaign(op.campaignName, transferItem.campaignName)
        : true;
      const isNotCurrent =
        op.name.trim().toLowerCase() !== (transferItem.operatorName ?? "").trim().toLowerCase();
      return sameCamp && isNotCurrent;
    });
  }, [transferItem, operators]);

  const handleOpenTransfer = (item: AttendanceDetailRow) => {
    setTransferItem(item);
    setTransferReason(TRANSFER_REASONS[0]);
    setTransferNote("");

    const hasSpecificPortfolio =
      item.campaignName && item.campaignName !== "Sem carteira";
    const peers = operators.filter((op) => {
      const sameCamp = hasSpecificPortfolio
        ? isSameCampaign(op.campaignName, item.campaignName)
        : true;
      return (
        sameCamp &&
        op.name.trim().toLowerCase() !== (item.operatorName ?? "").trim().toLowerCase()
      );
    });

    if (peers.length > 0) {
      setSelectedTargetId(peers[0].userId);
    } else {
      setSelectedTargetId("queue");
    }

    setIsTransferOpen(true);
  };

  const handleConfirmTransfer = async () => {
    if (!transferItem) return;

    let targetName = "";
    let targetInitials = "OP";
    let targetAssignedType: AttendanceDetailRow["assignedType"] = "human";
    const hasSpecificPortfolio =
      transferItem.campaignName && transferItem.campaignName !== "Sem carteira";

    if (selectedTargetId === "queue") {
      targetName = `Fila ${transferItem.campaignName}`;
      targetInitials = "FQ";
      targetAssignedType = "robot";
    } else {
      const targetOp = eligibleOperators.find((o) => o.userId === selectedTargetId);
      if (
        !targetOp ||
        (hasSpecificPortfolio && !isSameCampaign(targetOp.campaignName, transferItem.campaignName))
      ) {
        alert("Operador inválido para esta carteira.");
        return;
      }
      targetName = targetOp.name;
      targetInitials = targetOp.initials;
      targetAssignedType = "human";
    }

    setIsSubmitting(true);
    try {
      await fetch("/api/distribution/reassign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationIds: [transferItem.conversationId],
          targetAgentId: selectedTargetId === "queue" ? null : selectedTargetId,
          reason: `${transferReason}${transferNote ? ` — ${transferNote}` : ""}`,
        }),
      });
    } catch {
      // Fall through to local update if offline/demo
    }

    setAttendancesList((prev) =>
      prev.map((att) => {
        if (att.id !== transferItem.id) return att;
        return {
          ...att,
          operatorName: targetName,
          operatorInitials: targetInitials,
          assignedType: targetAssignedType,
          waitingMinutes: 0,
          waitingString: "agora",
          slaStatus: "good",
          waitingTarget: "operator",
          lastMessageSnippet: `Transferido para ${targetName} (${transferReason}${
            transferNote ? ` — ${transferNote}` : ""
          })`,
          lastMessageSender: "agent",
          lastMessageAt: "Agora",
          lastMessageTimestampMs: Date.now(),
        };
      })
    );

    setSuccessFeedback(
      `Atendimento de ${transferItem.clientName} transferido para ${targetName} (${transferItem.campaignName}).`
    );

    setIsSubmitting(false);
    setIsTransferOpen(false);
  };

  const getSlaWaitCell = (
    status: AttendanceDetailRow["slaStatus"],
    minutes: number,
    waitingTarget: AttendanceDetailRow["waitingTarget"],
  ) => {
    const duration = formatDurationCompact(minutes);

    // Semáforo inteligente: só marca Crítico/Alerta/No prazo quando o cliente
    // está aguardando a equipe. Quando a vez é do cliente, exibe estado neutro.
    if (waitingTarget === "client") {
      return (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-muted/50 px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
          <span>Sem retorno</span>
          <span className="opacity-45">·</span>
          <span className="font-semibold text-foreground/80">{duration}</span>
        </span>
      );
    }

    const pillConfig =
      status === "critical"
        ? {
            label: "Crítico",
            pillClass: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
            dotClass: "bg-rose-500",
          }
        : status === "warning"
          ? {
              label: "Alerta",
              pillClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
              dotClass: "bg-amber-500",
            }
          : {
              label: "No prazo",
              pillClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
              dotClass: "bg-emerald-500",
            };

    return (
      <span
        className={cn(
          "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium",
          pillConfig.pillClass,
        )}
      >
        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", pillConfig.dotClass)} />
        <span>{pillConfig.label}</span>
        <span className="opacity-45">·</span>
        <span className="font-semibold">{duration}</span>
      </span>
    );
  };

  const getStatusPill = (status: AttendanceDetailRow["negotiationStatus"], label: string) => {
    switch (status) {
      case "agreement_won":
        return (
          <Badge className="bg-emerald-500/15 text-emerald-500 border border-emerald-500/25 text-[10px] font-medium">
            {label}
          </Badge>
        );
      case "waiting_operator":
        return (
          <Badge className="bg-rose-500/15 text-rose-500 border border-rose-500/25 text-[10px] font-medium">
            {label}
          </Badge>
        );
      case "proposal_sent":
        return (
          <Badge variant="secondary" className="text-[10px] font-medium">
            {label}
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="border-border text-[10px] font-normal text-muted-foreground">
            {label}
          </Badge>
        );
    }
  };

  return (
    <div className="space-y-5">
      {successFeedback && (
        <div className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-2.5 text-xs text-foreground shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
            <span>{successFeedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessFeedback(null)}
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 1. Resumo de Atendimentos */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Atendimentos</span>
            <MessageSquare className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">{stats.total}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Ativos no momento</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">SLA Crítico</span>
            <AlertCircle className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-rose-500">{stats.critical}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Acima de 15 min</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Pendente Equipe</span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">{stats.waitingOperator}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Aguardando operador</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Pendente Cliente</span>
            <User className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">{stats.waitingClient}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Aguardando retorno</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Maior Espera</span>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">
            {stats.waitingOperator === 0 ? "Em dia" : formatDurationCompact(stats.maxWaitMinutes)}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Aguardando equipe</p>
        </div>
      </div>

      {/* 2. Barra de Filtros */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <ArrowUpDown className="h-3.5 w-3.5" />
              Ordenar:
            </span>
            <select
              value={sortDropdownValue}
              onChange={(e) => {
                if (e.target.value !== "custom") {
                  handlePresetSortChange(e.target.value as SortOption);
                }
              }}
              className="h-8 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted cursor-pointer transition-colors"
            >
              <option value="sla_critical">SLA mais crítico</option>
              <option value="last_interaction_desc">Últ. interação (mais recente)</option>
              <option value="duration_desc">Maior duração total</option>
              <option value="client_asc">Cliente (A–Z)</option>
              {sortDropdownValue === "custom" && (
                <option value="custom">Personalizada (coluna)</option>
              )}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              {isSales ? "Funil / Equipe:" : "Carteira:"}
            </span>
            <select
              value={portfolioFilter}
              onChange={(e) => setPortfolioFilter(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted cursor-pointer transition-colors"
            >
              <option value="all">Todas</option>
              {portfolios.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">SLA:</span>
            <select
              value={slaFilter}
              onChange={(e) => setSlaFilter(e.target.value as SlaFilter)}
              className="h-8 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted cursor-pointer transition-colors"
            >
              <option value="all">Todos</option>
              <option value="critical">Críticos (&gt;15m)</option>
              <option value="warning">Em alerta (5–15m)</option>
              <option value="good">No prazo (&lt;5m)</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Pendente:</span>
            <select
              value={waitingFilter}
              onChange={(e) => setWaitingFilter(e.target.value as WaitingFilter)}
              className="h-8 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted cursor-pointer transition-colors"
            >
              <option value="all">Todos</option>
              <option value="operator">{isSales ? "Consultor" : "Operador"}</option>
              <option value="client">{isSales ? "Lead / Cliente" : "Cliente"}</option>
            </select>
          </div>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder={
              isSales
                ? "Buscar lead, cliente ou telefone..."
                : "Buscar cliente, CPF ou telefone..."
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 pl-8 text-xs bg-background"
          />
        </div>
      </div>

      {/* 3. Tabela de Atendimentos */}
      <Card className="border border-border shadow-xs">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-sm font-semibold text-foreground">
                {isSales
                  ? `Leads & Atendimentos em Curso (${processed.length})`
                  : `Atendimentos em Curso (${processed.length})`}
              </CardTitle>
              <CardDescription className="text-xs">
                {isSales
                  ? "Acompanhamento de SLA, consultor responsável e etapa comercial"
                  : "Acompanhamento de SLA, responsável e etapa de negociação"}
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <SortableHeader
                    label="Últ. Interação"
                    sortKey="lastMessage"
                    activeSort={tableSort}
                    onSort={handleHeaderSort}
                    defaultDirection="desc"
                    className="py-2.5 pl-6 pr-3"
                  />
                  <SortableHeader
                    label={isSales ? "Lead / Cliente" : "Cliente"}
                    sortKey="client"
                    activeSort={tableSort}
                    onSort={handleHeaderSort}
                    defaultDirection="asc"
                    className="px-3 py-2.5"
                  />
                  <SortableHeader
                    label={isSales ? "Funil / Equipe" : "Carteira"}
                    sortKey="campaign"
                    activeSort={tableSort}
                    onSort={handleHeaderSort}
                    defaultDirection="asc"
                    className="px-3 py-2.5"
                  />
                  <SortableHeader
                    label={isSales ? "Consultor" : "Responsável"}
                    sortKey="operator"
                    activeSort={tableSort}
                    onSort={handleHeaderSort}
                    defaultDirection="asc"
                    className="px-3 py-2.5"
                  />
                  <SortableHeader
                    label="Etapa"
                    sortKey="stage"
                    activeSort={tableSort}
                    onSort={handleHeaderSort}
                    defaultDirection="asc"
                    className="px-3 py-2.5"
                  />
                  <SortableHeader
                    label="SLA / Espera"
                    sortKey="sla"
                    activeSort={tableSort}
                    onSort={handleHeaderSort}
                    defaultDirection="desc"
                    className="px-3 py-2.5"
                  />
                  <th className="px-3 py-2.5">Última Mensagem</th>
                  <th className="py-2.5 pl-3 pr-6 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-xs text-muted-foreground">
                      Carregando atendimentos...
                    </td>
                  </tr>
                ) : processed.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-xs text-muted-foreground">
                      Nenhum atendimento encontrado para os filtros aplicados.
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((item) => (
                    <tr
                      key={item.id}
                      className="transition-colors hover:bg-muted/30"
                    >
                      <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                        <div className="flex flex-col">
                          <span className="font-mono text-xs font-medium text-foreground">
                            {item.lastMessageAt}
                          </span>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            Aberto há {formatDurationCompact(item.totalDurationMinutes)}
                          </span>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div>
                          <p className="font-medium text-foreground">{item.clientName}</p>
                          <div className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                            <span>{item.cpf || "Sem CPF"}</span>
                            <span>·</span>
                            <span>{item.phone}</span>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <span className="font-medium text-foreground font-mono">{item.campaignName}</span>
                      </td>

                      <td className="px-3 py-3">
                        {item.assignedType === "human" ? (
                          <div className="flex items-center gap-2">
                            <Avatar className="h-6 w-6">
                              {item.operatorAvatar && <AvatarImage src={item.operatorAvatar} />}
                              <AvatarFallback className="text-[10px] bg-muted text-foreground font-semibold">
                                {item.operatorInitials}
                              </AvatarFallback>
                            </Avatar>
                            <span className="font-medium text-foreground">{item.operatorName}</span>
                          </div>
                        ) : (
                          <Badge variant="outline" className="border-border text-muted-foreground font-mono text-[10px] flex items-center gap-1 w-fit">
                            <Bot className="h-3 w-3" />
                            {item.assignedType === "ai" ? "Automático" : item.operatorName || "Triagem"}
                          </Badge>
                        )}
                      </td>

                      <td className="px-3 py-3">
                        {getStatusPill(item.negotiationStatus, item.negotiationStatusLabel)}
                      </td>

                      <td className="px-3 py-3">
                        {getSlaWaitCell(item.slaStatus, item.waitingMinutes, item.waitingTarget)}
                      </td>

                      <td className="px-3 py-3 max-w-[240px]">
                        <p className="text-[11px] text-muted-foreground truncate" title={item.lastMessageSnippet}>
                          <span className="font-medium text-foreground">
                            {item.lastMessageSender === "client" ? "Cliente: " : "Equipe: "}
                          </span>
                          {item.lastMessageSnippet}
                        </p>
                      </td>

                      <td className="py-3 pl-3 pr-6 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenTransfer(item)}
                            className="h-7 text-xs gap-1 font-medium cursor-pointer"
                            title={`Transferir dentro da carteira ${item.campaignName}`}
                          >
                            <ArrowRightLeft className="h-3 w-3" />
                            Transferir
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => router.push(`/inbox?c=${item.conversationId || item.id}`)}
                            className="h-7 text-xs text-primary gap-1 cursor-pointer"
                          >
                            Abrir
                            <ChevronRight className="h-3 w-3" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {processed.length > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-border/60 px-6 py-3 text-xs text-muted-foreground">
              <span className="font-mono">
                Exibindo {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, processed.length)} de {processed.length}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-7 px-2.5 text-xs cursor-pointer"
                >
                  Anterior
                </Button>
                <span className="font-mono text-[11px]">
                  {safePage} / {totalPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 px-2.5 text-xs cursor-pointer"
                >
                  Próxima
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. MODAL DE TRANSFERÊNCIA */}
      <Dialog open={isTransferOpen} onOpenChange={setIsTransferOpen}>
        <DialogContent className="sm:max-w-lg p-0 overflow-hidden border-border bg-card shadow-xl">
          {transferItem && (
            <div>
              <div className="p-5 pb-4 border-b border-border/60">
                <DialogTitle className="text-base font-semibold text-foreground">
                  Transferir Atendimento
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap mt-1">
                  <span>{transferItem.clientName}</span>
                  <span>·</span>
                  <span className="font-mono">{transferItem.cpf || "CPF não informado"}</span>
                  <span>·</span>
                  <span className="font-mono">{transferItem.campaignName}</span>
                </DialogDescription>
              </div>

              <div className="p-5 space-y-4">
                <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span>
                    Transferência restrita aos operadores habilitados na carteira{" "}
                    <strong className="font-medium text-foreground">{transferItem.campaignName}</strong>.
                  </span>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-foreground">
                      Destino
                    </label>
                    <span className="text-[11px] text-muted-foreground">
                      {eligibleOperators.length} operador(es) na carteira
                    </span>
                  </div>

                  <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                    <div
                      onClick={() => setSelectedTargetId("queue")}
                      className={cn(
                        "flex items-center justify-between rounded-lg border p-3 cursor-pointer transition-colors text-xs",
                        selectedTargetId === "queue"
                          ? "border-primary bg-primary/5"
                          : "border-border bg-card hover:bg-muted/30"
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        <Workflow className="h-4 w-4 text-muted-foreground shrink-0" />
                        <div>
                          <span className="font-medium text-foreground">
                            Fila da carteira ({transferItem.campaignName})
                          </span>
                          <p className="text-[11px] text-muted-foreground">
                            Redistribuição automática para o próximo operador livre
                          </p>
                        </div>
                      </div>
                    </div>

                    {eligibleOperators.map((op) => (
                      <div
                        key={op.userId}
                        onClick={() => setSelectedTargetId(op.userId)}
                        className={cn(
                          "flex items-center justify-between rounded-lg border p-3 cursor-pointer transition-colors text-xs",
                          selectedTargetId === op.userId
                            ? "border-primary bg-primary/5"
                            : "border-border bg-card hover:bg-muted/30"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <Avatar className="h-7 w-7">
                            <AvatarFallback className="text-[10px] bg-muted text-foreground font-semibold">
                              {op.initials}
                            </AvatarFallback>
                          </Avatar>
                          <div>
                            <span className="font-medium text-foreground">{op.name}</span>
                            <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono">
                              <span>{op.activeChats} ativos</span>
                              <span>·</span>
                              <span>{op.occupancyPercent}% ocupação</span>
                              <span>·</span>
                              <span>TMA {op.tmaString}</span>
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-muted-foreground">
                          {op.conversionRate.toFixed(0)}% conv.
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-medium text-foreground">
                    Motivo
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    {TRANSFER_REASONS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setTransferReason(r)}
                        className={cn(
                          "rounded-md border px-2.5 py-1.5 text-[11px] font-medium text-left transition-colors cursor-pointer",
                          transferReason === r
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:bg-muted/40"
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <Input
                    placeholder="Observação interna (opcional)..."
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    className="h-8 text-xs bg-background mt-2"
                  />
                </div>
              </div>

              <div className="px-5 py-3 border-t border-border/60 bg-muted/20 flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsTransferOpen(false)}
                  disabled={isSubmitting}
                  className="text-xs h-8 cursor-pointer"
                >
                  Cancelar
                </Button>
                <Button
                  size="sm"
                  onClick={handleConfirmTransfer}
                  disabled={!selectedTargetId || isSubmitting}
                  className="text-xs h-8 gap-1.5 cursor-pointer"
                >
                  {isSubmitting ? (
                    <span>Transferindo...</span>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Confirmar
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
