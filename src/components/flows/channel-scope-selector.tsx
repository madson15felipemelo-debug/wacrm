"use client";

import { useEffect, useMemo, useState } from "react";
import { Building2, Check, Globe, Phone, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WhatsAppChannelSummary } from "@/lib/whatsapp/resolve-config";

/**
 * Shared lightweight cache so opening the editor, toggling Canvas ⇄ List,
 * or browsing /flows doesn't re-fetch `/api/whatsapp/config?list=true` repeatedly.
 */
let cachedChannels: WhatsAppChannelSummary[] | null = null;
let inflightPromise: Promise<WhatsAppChannelSummary[]> | null = null;

export function useWhatsAppChannels(): {
  channels: WhatsAppChannelSummary[];
  loading: boolean;
} {
  const [channels, setChannels] = useState<WhatsAppChannelSummary[]>(
    () => cachedChannels ?? [],
  );
  const [loading, setLoading] = useState(() => cachedChannels === null);

  useEffect(() => {
    let alive = true;
    if (cachedChannels !== null) {
      return () => {
        alive = false;
      };
    }
    if (!inflightPromise) {
      inflightPromise = fetch("/api/whatsapp/config?list=true")
        .then((r) => (r.ok ? r.json() : { channels: [] }))
        .then((j: { channels?: WhatsAppChannelSummary[] }) => {
          const list = Array.isArray(j.channels) ? j.channels : [];
          cachedChannels = list;
          return list;
        })
        .catch(() => [])
        .finally(() => {
          inflightPromise = null;
        });
    }
    inflightPromise.then((list) => {
      if (!alive) return;
      setChannels(list);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  return { channels, loading };
}

export function readChannelScope(triggerConfig: Record<string, unknown> | null | undefined): {
  whatsappConfigIds: string[];
  bmNames: string[];
  retriggerOnReopen: boolean;
} {
  const ids = Array.isArray(triggerConfig?.whatsapp_config_ids)
    ? (triggerConfig.whatsapp_config_ids as unknown[]).filter(
        (x): x is string => typeof x === "string" && x.trim().length > 0,
      )
    : [];
  const bms = Array.isArray(triggerConfig?.bm_names)
    ? (triggerConfig.bm_names as unknown[]).filter(
        (x): x is string => typeof x === "string" && x.trim().length > 0,
      )
    : [];
  return {
    whatsappConfigIds: ids,
    bmNames: bms,
    retriggerOnReopen: Boolean(triggerConfig?.retrigger_on_reopen),
  };
}

export function formatChannelScopeSummary(
  triggerConfig: Record<string, unknown> | null | undefined,
  channels: WhatsAppChannelSummary[],
): string {
  const { whatsappConfigIds, bmNames } = readChannelScope(triggerConfig);
  if (whatsappConfigIds.length === 0 && bmNames.length === 0) {
    return "Todos os números e BMs";
  }
  const parts: string[] = [];
  for (const bm of bmNames) {
    parts.push(`BM: ${bm}`);
  }
  for (const id of whatsappConfigIds) {
    const ch = channels.find((c) => c.id === id);
    if (ch) {
      parts.push(ch.label || ch.display_phone || ch.phone_number_id);
    } else {
      parts.push("Número selecionado");
    }
  }
  return parts.join(" · ");
}

interface ChannelScopeSelectorProps {
  triggerType: "keyword" | "first_inbound_message" | "manual";
  triggerConfig: Record<string, unknown>;
  onChange: (nextTriggerConfig: Record<string, unknown>) => void;
  compact?: boolean;
}

export function ChannelScopeSelector({
  triggerType,
  triggerConfig,
  onChange,
  compact = false,
}: ChannelScopeSelectorProps) {
  const { channels, loading } = useWhatsAppChannels();
  const { whatsappConfigIds, bmNames, retriggerOnReopen } = useMemo(
    () => readChannelScope(triggerConfig),
    [triggerConfig],
  );

  // Distinct non-empty BM names across connected channels.
  const bmGroups = useMemo(() => {
    const map = new Map<string, WhatsAppChannelSummary[]>();
    for (const ch of channels) {
      const bm = (ch.bm_name ?? "").trim();
      if (!bm) continue;
      const list = map.get(bm) ?? [];
      list.push(ch);
      map.set(bm, list);
    }
    return Array.from(map.entries()).map(([bmName, items]) => ({
      bmName,
      items,
    }));
  }, [channels]);

  const isAllChannels =
    whatsappConfigIds.length === 0 && bmNames.length === 0;

  if (triggerType === "manual") {
    return null;
  }

  function updateScope(nextIds: string[], nextBms: string[]) {
    const next: Record<string, unknown> = { ...triggerConfig };
    if (nextIds.length > 0) {
      next.whatsapp_config_ids = nextIds;
    } else {
      delete next.whatsapp_config_ids;
    }
    if (nextBms.length > 0) {
      next.bm_names = nextBms;
    } else {
      delete next.bm_names;
    }
    onChange(next);
  }

  function toggleNumber(id: string) {
    const exists = whatsappConfigIds.includes(id);
    const nextIds = exists
      ? whatsappConfigIds.filter((x) => x !== id)
      : [...whatsappConfigIds, id];
    updateScope(nextIds, bmNames);
  }

  function toggleBm(bmName: string) {
    const exists = bmNames.some(
      (b) => b.trim().toLowerCase() === bmName.trim().toLowerCase(),
    );
    const nextBms = exists
      ? bmNames.filter(
          (b) => b.trim().toLowerCase() !== bmName.trim().toLowerCase(),
        )
      : [...bmNames, bmName];
    updateScope(whatsappConfigIds, nextBms);
  }

  function toggleRetrigger() {
    const next: Record<string, unknown> = { ...triggerConfig };
    if (retriggerOnReopen) {
      delete next.retrigger_on_reopen;
    } else {
      next.retrigger_on_reopen = true;
    }
    onChange(next);
  }

  return (
    <div className={cn("flex flex-col gap-3", compact ? "text-xs" : "text-sm")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Números / BMs onde este fluxo dispara
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            Escolha <strong>Todos</strong> ou selecione dinamicamente apenas os
            números ou BMs desejados.
          </p>
        </div>
        <button
          type="button"
          onClick={() => updateScope([], [])}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors",
            isAllChannels
              ? "border-primary/50 bg-primary/15 text-primary"
              : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Globe className="h-3.5 w-3.5" />
          Todos os números e BMs
          {isAllChannels && <Check className="h-3 w-3" />}
        </button>
      </div>

      {loading ? (
        <p className="text-xs text-muted-foreground">
          Carregando números e BMs conectados…
        </p>
      ) : channels.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Nenhum número de WhatsApp conectado ainda.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {/* Seleção por BM inteira */}
          {bmGroups.length > 0 && (
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Building2 className="h-3 w-3" />
                Selecionar por BM inteira (inclui futuros números desta BM)
              </p>
              <div className="flex flex-wrap gap-2">
                {bmGroups.map(({ bmName, items }) => {
                  const selected = bmNames.some(
                    (b) =>
                      b.trim().toLowerCase() === bmName.trim().toLowerCase(),
                  );
                  return (
                    <button
                      key={bmName}
                      type="button"
                      onClick={() => toggleBm(bmName)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors",
                        selected
                          ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                          : "border-border bg-muted/30 text-foreground hover:border-primary/40 hover:bg-muted/60",
                      )}
                    >
                      <Building2 className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      <span className="font-medium">{bmName}</span>
                      <span className="rounded bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {items.length}{" "}
                        {items.length === 1 ? "número" : "números"}
                      </span>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Seleção por número específico */}
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <Phone className="h-3 w-3" />
              Ou selecionar números específicos
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {channels.map((ch) => {
                const selectedDirect = whatsappConfigIds.includes(ch.id);
                const selectedViaBm = Boolean(
                  ch.bm_name &&
                    bmNames.some(
                      (b) =>
                        b.trim().toLowerCase() ===
                        ch.bm_name!.trim().toLowerCase(),
                    ),
                );
                const active = selectedDirect || selectedViaBm;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => toggleNumber(ch.id)}
                    className={cn(
                      "flex items-start justify-between gap-2 rounded-lg border p-2.5 text-left transition-colors",
                      selectedDirect
                        ? "border-primary/60 bg-primary/10 text-foreground"
                        : selectedViaBm
                          ? "border-emerald-500/40 bg-emerald-500/5 text-foreground"
                          : "border-border bg-muted/20 text-foreground hover:border-primary/30 hover:bg-muted/50",
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">
                        {ch.label || ch.display_phone || ch.phone_number_id}
                      </p>
                      {ch.display_phone && (
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          {ch.display_phone}
                        </p>
                      )}
                      {ch.bm_name && (
                        <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                          BM: {ch.bm_name}
                        </p>
                      )}
                    </div>
                    <span
                      className={cn(
                        "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                        active
                          ? selectedDirect
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-emerald-500 bg-emerald-500/20 text-emerald-400"
                          : "border-border bg-background",
                      )}
                    >
                      {active && <Check className="h-3 w-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Opção extra para first_inbound_message: reabrir conversa encerrada */}
      {triggerType === "first_inbound_message" && (
        <label className="mt-1 flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-muted/20 p-2.5 transition-colors hover:bg-muted/40">
          <input
            type="checkbox"
            checked={retriggerOnReopen}
            onChange={toggleRetrigger}
            className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
          />
          <div className="min-w-0">
            <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <RefreshCw className="h-3.5 w-3.5 text-primary" />
              Disparar também ao reabrir conversa finalizada
            </span>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Se ativado, o fluxo inicia tanto no 1º contato quanto quando um
              lead retorna depois de uma conversa já encerrada (sem interromper
              conversas abertas).
            </p>
          </div>
        </label>
      )}
    </div>
  );
}
