"use client";

import { useState, useMemo } from "react";
import type { MailingPerformanceRow } from "@/lib/dashboard/operational-queries";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Send,
  AlertOctagon,
  MessageSquare,
  UserCheck,
  CheckCircle2,
  Search,
  Download,
} from "lucide-react";
import {
  SortableHeader,
  toggleSortState,
  type SortDirection,
  type SortState,
} from "@/components/ui/sortable-header";

type MailingSortKey =
  | "date"
  | "name"
  | "campaignName"
  | "status"
  | "sentCount"
  | "invalidCount"
  | "repliedCount"
  | "transferredToHumanCount"
  | "agreementsCount"
  | "conversionRate";

interface MailingPerformanceTabProps {
  mailings: MailingPerformanceRow[];
  loading?: boolean;
  mode?: "collection" | "sales";
}

export function MailingPerformanceTab({
  mailings,
  loading = false,
  mode = "collection",
}: MailingPerformanceTabProps) {
  const isSales = mode === "sales";
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortState<MailingSortKey>>({
    key: "date",
    direction: "desc",
  });

  const handleSort = (key: MailingSortKey, defaultDir: SortDirection = "desc") => {
    setSort((prev) => toggleSortState(prev, key, defaultDir));
  };

  const filtered = useMemo(() => {
    const base = !search.trim()
      ? [...mailings]
      : mailings.filter((m) => {
          const q = search.toLowerCase();
          return (
            m.name.toLowerCase().includes(q) ||
            m.campaignName.toLowerCase().includes(q)
          );
        });
    const dir = sort.direction === "asc" ? 1 : -1;
    base.sort((a, b) => {
      switch (sort.key) {
        case "date":
          return ((a.dateMs ?? 0) - (b.dateMs ?? 0)) * dir;
        case "name":
          return a.name.localeCompare(b.name, "pt-BR") * dir;
        case "campaignName":
          return a.campaignName.localeCompare(b.campaignName, "pt-BR") * dir;
        case "status":
          return a.status.localeCompare(b.status, "pt-BR") * dir;
        case "sentCount":
          return (a.sentCount - b.sentCount) * dir;
        case "invalidCount":
          return (a.invalidCount - b.invalidCount) * dir;
        case "repliedCount":
          return (a.repliedCount - b.repliedCount) * dir;
        case "transferredToHumanCount":
          return (a.transferredToHumanCount - b.transferredToHumanCount) * dir;
        case "agreementsCount":
          return (a.agreementsCount - b.agreementsCount) * dir;
        case "conversionRate":
          return (a.conversionRate - b.conversionRate) * dir;
        default:
          return 0;
      }
    });
    return base;
  }, [mailings, search, sort]);

  const totals = useMemo(() => {
    const totalSent = mailings.reduce((acc, m) => acc + m.sentCount, 0);
    const totalInvalid = mailings.reduce((acc, m) => acc + m.invalidCount, 0);
    const totalDelivered = mailings.reduce((acc, m) => acc + m.deliveredCount, 0);
    const totalReplied = mailings.reduce((acc, m) => acc + m.repliedCount, 0);
    const totalTransferred = mailings.reduce((acc, m) => acc + m.transferredToHumanCount, 0);
    const totalAgreements = mailings.reduce((acc, m) => acc + m.agreementsCount, 0);

    const validRate = totalSent > 0 ? ((totalDelivered / totalSent) * 100).toFixed(1) : "0";
    const avgResponseRate = totalDelivered > 0 ? ((totalReplied / totalDelivered) * 100).toFixed(1) : "0";
    const avgTransferredRate = totalReplied > 0 ? ((totalTransferred / totalReplied) * 100).toFixed(1) : "0";
    const overallConversion = totalSent > 0 ? ((totalAgreements / totalSent) * 100).toFixed(1) : "0";

    return {
      totalSent,
      totalInvalid,
      totalDelivered,
      totalReplied,
      totalTransferred,
      totalAgreements,
      validRate,
      avgResponseRate,
      avgTransferredRate,
      overallConversion,
    };
  }, [mailings]);

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const headers = [
      "Data",
      "Lote",
      "Modelo/Carteira",
      "Status",
      "Enviadas",
      "Invalidos",
      "Entregues",
      "Respostas",
      "Transbordo",
      "Acordos",
      "Conversao (%)",
    ];
    const rows = filtered.map((m) => [
      m.date,
      `"${m.name.replace(/"/g, '""')}"`,
      `"${m.campaignName.replace(/"/g, '""')}"`,
      m.status,
      m.sentCount,
      m.invalidCount,
      m.deliveredCount,
      m.repliedCount,
      m.transferredToHumanCount,
      m.agreementsCount,
      m.conversionRate,
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "relatorio_disparos.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getStatusBadge = (status: MailingPerformanceRow["status"]) => {
    switch (status) {
      case "completed":
        return (
          <Badge variant="outline" className="border-emerald-500/25 bg-emerald-500/10 text-emerald-500 font-mono text-[10px]">
            Concluído
          </Badge>
        );
      case "in_progress":
        return (
          <Badge variant="outline" className="border-sky-500/25 bg-sky-500/10 text-sky-500 font-mono text-[10px]">
            Em andamento
          </Badge>
        );
      case "scheduled":
        return (
          <Badge variant="outline" className="border-border text-muted-foreground font-mono text-[10px]">
            Agendado
          </Badge>
        );
      case "paused":
        return (
          <Badge variant="outline" className="border-amber-500/25 bg-amber-500/10 text-amber-500 font-mono text-[10px]">
            Pausado
          </Badge>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Resumo de Disparos */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Disparados</span>
            <Send className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">
            {totals.totalSent.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {totals.validRate}% entregues
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Inválidos</span>
            <AlertOctagon className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">
            {totals.totalInvalid}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {totals.totalSent > 0 ? ((totals.totalInvalid / totals.totalSent) * 100).toFixed(1) : 0}% de falha
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Taxa de Resposta</span>
            <MessageSquare className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">
            {totals.avgResponseRate}%
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {totals.totalReplied} respostas
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">Transbordo</span>
            <UserCheck className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-foreground">
            {totals.totalTransferred}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {totals.avgTransferredRate}% das respostas
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[11px] font-medium uppercase tracking-wider">
              {isSales ? "Fechamentos" : "Acordos"}
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold font-mono text-emerald-500">
            {totals.totalAgreements}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {totals.overallConversion}% sobre o total
          </p>
        </div>
      </div>

      {/* 2. Tabela de Mailings */}
      <Card className="border border-border shadow-xs">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-sm font-semibold text-foreground">
                {isSales
                  ? "Desempenho por Campanha / Lote de Disparo"
                  : "Desempenho por Lote de Disparo"}
              </CardTitle>
              <CardDescription className="text-xs">
                {isSales
                  ? "Entrega, respostas de leads, atendimento comercial e vendas geradas"
                  : "Entrega, respostas, encaminhamento para equipe e conversão"}
              </CardDescription>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative w-full sm:w-60">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Buscar lote..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCsv}
                disabled={filtered.length === 0}
                className="h-8 gap-1.5 text-xs cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <SortableHeader label="Data" sortKey="date" activeSort={sort} onSort={handleSort} defaultDirection="desc" className="py-2.5 pl-6 pr-3" />
                  <SortableHeader label="Lote" sortKey="name" activeSort={sort} onSort={handleSort} defaultDirection="asc" className="px-3 py-2.5" />
                  <SortableHeader label="Template" sortKey="campaignName" activeSort={sort} onSort={handleSort} defaultDirection="asc" className="px-3 py-2.5" />
                  <SortableHeader label="Status" sortKey="status" activeSort={sort} onSort={handleSort} defaultDirection="asc" align="center" className="px-3 py-2.5" />
                  <SortableHeader label="Enviadas" sortKey="sentCount" activeSort={sort} onSort={handleSort} defaultDirection="desc" align="center" className="px-3 py-2.5" />
                  <SortableHeader label="Inválidos" sortKey="invalidCount" activeSort={sort} onSort={handleSort} defaultDirection="desc" align="center" className="px-3 py-2.5" />
                  <SortableHeader label="Respostas" sortKey="repliedCount" activeSort={sort} onSort={handleSort} defaultDirection="desc" align="center" className="px-3 py-2.5" />
                  <SortableHeader label="Transbordo" sortKey="transferredToHumanCount" activeSort={sort} onSort={handleSort} defaultDirection="desc" align="center" className="px-3 py-2.5" />
                  <SortableHeader label={isSales ? "Fechamentos" : "Acordos"} sortKey="agreementsCount" activeSort={sort} onSort={handleSort} defaultDirection="desc" align="center" className="px-3 py-2.5" buttonClassName="font-semibold text-emerald-500 hover:text-emerald-400" />
                  <SortableHeader label="Conversão" sortKey="conversionRate" activeSort={sort} onSort={handleSort} defaultDirection="desc" align="right" className="py-2.5 pl-3 pr-6" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-xs text-muted-foreground">
                      Carregando lotes de disparo...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-xs text-muted-foreground">
                      Nenhum lote de disparo registrado no período.
                    </td>
                  </tr>
                ) : (
                  filtered.map((m) => (
                    <tr key={m.id} className="transition-colors hover:bg-muted/30">
                      <td className="py-3 pl-6 pr-3 whitespace-nowrap font-mono text-muted-foreground">
                        {m.date}
                      </td>

                      <td className="px-3 py-3">
                        <div className="font-medium text-foreground font-mono">{m.name}</div>
                      </td>

                      <td className="px-3 py-3 text-muted-foreground">
                        {m.campaignName}
                      </td>

                      <td className="px-3 py-3 text-center">{getStatusBadge(m.status)}</td>

                      <td className="px-3 py-3 text-center font-mono font-medium text-foreground">
                        {m.sentCount}
                      </td>

                      <td className="px-3 py-3 text-center font-mono text-muted-foreground">
                        {m.invalidCount}{" "}
                        <span className="text-[10px]">({m.invalidRate}%)</span>
                      </td>

                      <td className="px-3 py-3 text-center font-mono text-foreground">
                        {m.repliedCount}{" "}
                        <span className="text-[10px] text-muted-foreground">({m.responseRate}%)</span>
                      </td>

                      <td className="px-3 py-3 text-center font-mono text-foreground">
                        {m.transferredToHumanCount}{" "}
                        <span className="text-[10px] text-muted-foreground">({m.transferredRate}%)</span>
                      </td>

                      <td className="px-3 py-3 text-center font-mono font-semibold text-emerald-500">
                        {m.agreementsCount}
                      </td>

                      <td className="py-3 pl-3 pr-6 text-right font-mono font-medium text-foreground">
                        {m.conversionRate}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
