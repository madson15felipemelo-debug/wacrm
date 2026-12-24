'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Wifi,
  Zap,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { WhatsAppChannelSummary } from '@/lib/whatsapp/resolve-config';

const SELECTED_CHANNEL_STORAGE_KEY = 'wacrm.healthBar.selectedConfigId';

export interface WhatsAppQuotaInfo {
  tierCode: string;
  dailyLimit: number;
  usedLast24h: number;
  remainingToday: number;
  usedLast7d: number;
  upgradeTarget7d: number;
  nextTierLimit: number;
  nextTierLabel: string;
  businessVerificationStatus?: string | null;
}

export interface WhatsAppPhoneHealth {
  id?: string;
  verified_name: string;
  display_phone_number: string;
  quality_rating: string;
  status?: string;
  messaging_limit_tier?: string;
  name_status?: string;
  profile_picture_url?: string | null;
  is_primary?: boolean;
  quota?: WhatsAppQuotaInfo;
}

export function getQualityMeta(ratingRaw: string | undefined) {
  const rating = (ratingRaw || '').toUpperCase();
  if (rating === 'GREEN') {
    return {
      level: 'good' as const,
      label: 'Saúde Boa',
      shortLabel: 'Boa',
      description: 'Qualidade alta na Meta · entregas sem restrições',
      badgeClass:
        'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
      dotClass: 'bg-emerald-500',
      barActiveClass: 'bg-emerald-500',
      activeBars: 3,
      icon: CheckCircle2,
    };
  }
  if (rating === 'YELLOW') {
    return {
      level: 'medium' as const,
      label: 'Saúde Média',
      shortLabel: 'Média',
      description: 'Atenção · houve bloqueios recentes de destinatários',
      badgeClass:
        'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
      dotClass: 'bg-amber-500',
      barActiveClass: 'bg-amber-500',
      activeBars: 2,
      icon: AlertTriangle,
    };
  }
  if (rating === 'RED') {
    return {
      level: 'low' as const,
      label: 'Saúde Baixa',
      shortLabel: 'Baixa',
      description: 'Crítica · revise a frequência e os modelos de disparo',
      badgeClass:
        'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400',
      dotClass: 'bg-red-500',
      barActiveClass: 'bg-red-500',
      activeBars: 1,
      icon: ShieldAlert,
    };
  }
  return {
    level: 'good' as const,
    label: 'Saúde Boa',
    shortLabel: 'Boa',
    description: 'Linha ativa e pronta para operação',
    badgeClass:
      'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    dotClass: 'bg-emerald-500',
    barActiveClass: 'bg-emerald-500',
    activeBars: 3,
    icon: CheckCircle2,
  };
}

export function formatPhoneStatus(statusRaw: string | undefined) {
  const status = (statusRaw || 'CONNECTED').toUpperCase();
  switch (status) {
    case 'CONNECTED':
      return {
        label: 'Conectado',
        tone: 'ok' as const,
        className:
          'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
      };
    case 'FLAGGED':
      return {
        label: 'Sinalizado',
        tone: 'warn' as const,
        className:
          'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
      };
    case 'RESTRICTED':
      return {
        label: 'Restrito',
        tone: 'danger' as const,
        className:
          'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400',
      };
    case 'PENDING':
      return {
        label: 'Pendente',
        tone: 'warn' as const,
        className:
          'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
      };
    default:
      return {
        label: status,
        tone: 'ok' as const,
        className: 'border-border bg-muted text-foreground',
      };
  }
}

export function formatMessagingTier(tierRaw: string | undefined): string {
  const tier = (tierRaw || '').toUpperCase();
  switch (tier) {
    case 'TIER_50':
      return '50 envios / 24h';
    case 'TIER_250':
      return '250 envios / 24h';
    case 'TIER_1K':
      return '1.000 envios / 24h';
    case 'TIER_2K':
      return '2.000 envios / 24h';
    case 'TIER_10K':
      return '10.000 envios / 24h';
    case 'TIER_100K':
      return '100.000 envios / 24h';
    case 'TIER_UNLIMITED':
      return 'Ilimitado';
    default:
      return '250 envios / 24h';
  }
}

function parseProfilePayload(payload: unknown): WhatsAppPhoneHealth | null {
  const data = payload as {
    phones?: WhatsAppPhoneHealth[];
    phone?: WhatsAppPhoneHealth;
    profile?: { profile_picture_url?: string | null };
  } | null;
  if (!data) return null;
  if (Array.isArray(data.phones) && data.phones.length > 0) {
    return data.phones.find((p) => p.is_primary) ?? data.phones[0];
  }
  if (data.phone) {
    return {
      ...data.phone,
      profile_picture_url: data.profile?.profile_picture_url ?? null,
      is_primary: true,
    };
  }
  return null;
}

export function WhatsAppNumberHealthBar({
  configId,
}: {
  configId?: string | null;
} = {}) {
  const isPinned = Boolean(configId);

  const [channels, setChannels] = useState<WhatsAppChannelSummary[]>([]);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);

  // Per-channel health cache in state so switching between BMs/numbers or
  // expanding "Ver todos" reuses already-loaded data without redundant fetches.
  const [healthByConfigId, setHealthByConfigId] = useState<
    Record<string, WhatsAppPhoneHealth | null>
  >({});
  const healthCacheRef = useRef<Record<string, WhatsAppPhoneHealth | null>>({});

  const [loadingActive, setLoadingActive] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);

  // 1. Load connected WhatsApp channels once (fast DB-only endpoint, no Meta ping)
  useEffect(() => {
    let alive = true;
    fetch('/api/whatsapp/config?list=true', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { channels: [] }))
      .then((json: { channels?: WhatsAppChannelSummary[] }) => {
        if (!alive) return;
        const list = Array.isArray(json.channels) ? json.channels : [];
        setChannels(list);

        if (!isPinned && list.length > 0) {
          let saved: string | null = null;
          try {
            saved = window.localStorage.getItem(SELECTED_CHANNEL_STORAGE_KEY);
          } catch {
            // ignore storage errors
          }
          const validSaved = saved && list.some((c) => c.id === saved) ? saved : null;
          const primary = list.find((c) => c.is_primary)?.id ?? list[0].id;
          setSelectedConfigId(validSaved ?? primary);
        }
        setChannelsLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setChannels([]);
        setChannelsLoaded(true);
      });

    return () => {
      alive = false;
    };
  }, [isPinned]);

  // Effective channel ID shown in the main 1-row bar
  const activeConfigId = useMemo(() => {
    if (configId) return configId;
    if (selectedConfigId) return selectedConfigId;
    const primary = channels.find((c) => c.is_primary)?.id ?? channels[0]?.id;
    return primary ?? null;
  }, [configId, selectedConfigId, channels]);

  // Group channels by BM for the dropdown and expanded drawer
  const bmGroups = useMemo(() => {
    const map = new Map<string, WhatsAppChannelSummary[]>();
    for (const ch of channels) {
      const bm = (ch.bm_name ?? '').trim() || 'Sem BM informada';
      const arr = map.get(bm) ?? [];
      arr.push(ch);
      map.set(bm, arr);
    }
    return Array.from(map.entries()).map(([bmName, items]) => ({
      bmName,
      items,
    }));
  }, [channels]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeConfigId) ?? null,
    [channels, activeConfigId],
  );

  // Fetch health for a single channel ID (uses server 60s cache unless forceRefresh=true)
  const fetchChannelHealth = useCallback(
    async (targetId: string | null, forceRefresh = false) => {
      const key = targetId ?? '__default__';
      if (!forceRefresh && key in healthCacheRef.current) {
        return healthCacheRef.current[key];
      }
      try {
        const params = new URLSearchParams();
        if (targetId) params.set('config_id', targetId);
        if (forceRefresh) params.set('refresh', 'true');
        const qs = params.toString();
        const url = qs ? `/api/whatsapp/profile?${qs}` : '/api/whatsapp/profile';
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) return null;
        const payload = await res.json();
        const parsed = parseProfilePayload(payload);
        healthCacheRef.current[key] = parsed;
        setHealthByConfigId((prev) => ({ ...prev, [key]: parsed }));
        return parsed;
      } catch {
        return null;
      }
    },
    [],
  );

  // 2. Fetch ONLY the active channel when it changes (keeps Dashboard fast!)
  useEffect(() => {
    if (!channelsLoaded) return;
    if (channels.length === 0 && !configId) {
      setLoadingActive(false);
      return;
    }
    const key = activeConfigId ?? '__default__';
    if (key in healthCacheRef.current) {
      setLoadingActive(false);
      return;
    }
    let alive = true;
    setLoadingActive(true);
    void fetchChannelHealth(activeConfigId, false).finally(() => {
      if (alive) setLoadingActive(false);
    });
    return () => {
      alive = false;
    };
  }, [channelsLoaded, channels.length, configId, activeConfigId, fetchChannelHealth]);

  // 3. When user expands "Ver todos", fetch any not-yet-loaded channels on demand
  useEffect(() => {
    if (!showAll || channels.length <= 1) return;
    const missing = channels.filter((c) => !(c.id in healthCacheRef.current));
    if (missing.length === 0) return;

    let alive = true;
    setLoadingAll(true);
    Promise.all(missing.map((c) => fetchChannelHealth(c.id, false))).finally(() => {
      if (alive) setLoadingAll(false);
    });
    return () => {
      alive = false;
    };
  }, [showAll, channels, fetchChannelHealth]);

  const handleSelectChannel = useCallback((id: string) => {
    setSelectedConfigId(id);
    try {
      window.localStorage.setItem(SELECTED_CHANNEL_STORAGE_KEY, id);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (showAll && channels.length > 1) {
        await Promise.all(channels.map((c) => fetchChannelHealth(c.id, true)));
      } else {
        await fetchChannelHealth(activeConfigId, true);
      }
    } finally {
      setRefreshing(false);
    }
  }, [showAll, channels, activeConfigId, fetchChannelHealth]);

  const activeKey = activeConfigId ?? '__default__';
  const activeHealth = healthByConfigId[activeKey] ?? null;
  const canSwitch = !isPinned && channels.length > 1;

  if (channelsLoaded && channels.length === 0 && !activeHealth) {
    return null;
  }

  const quality = getQualityMeta(activeHealth?.quality_rating);
  const statusMeta = formatPhoneStatus(activeHealth?.status);
  const tierLabel = formatMessagingTier(activeHealth?.messaging_limit_tier);
  const displayTitle =
    activeChannel?.label || activeHealth?.verified_name || 'WhatsApp Oficial';
  const displayPhone =
    activeHealth?.display_phone_number || activeChannel?.display_phone || '';
  const activeBmName = (activeChannel?.bm_name ?? '').trim();

  return (
    <div className="rounded-xl border border-border bg-card shadow-2xs overflow-hidden">
      {/* ================= COMPACT 1-ROW PRIMARY BAR ================= */}
      {loadingActive && !activeHealth ? (
        <div className="flex items-center gap-3.5 px-4 py-3.5">
          <Avatar className="size-10 shrink-0 ring-1 ring-border">
            <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">
              WA
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">
              Verificando linha {activeChannel?.label || 'do WhatsApp'}...
            </p>
            <p className="text-xs text-muted-foreground">
              Consultando qualidade e status na API da Meta...
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 px-4 py-2.5 xl:flex-row xl:items-center xl:justify-between">
          {/* Left: Avatar + Clean 2-line Identity & BM Switcher */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Avatar className="size-9 shrink-0 ring-1 ring-border">
              {activeHealth?.profile_picture_url ? (
                <AvatarImage
                  src={activeHealth.profile_picture_url}
                  alt={displayTitle}
                />
              ) : null}
              <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">
                {displayTitle.charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>

            {canSwitch ? (
              <DropdownMenu>
                <DropdownMenuTrigger className="group flex min-w-0 flex-col items-start rounded-lg px-2 py-1 -mx-2 -my-1 text-left transition-colors hover:bg-muted/70 focus:outline-none cursor-pointer">
                  <div className="flex max-w-full items-center gap-1.5">
                    <span className="truncate text-sm font-semibold leading-tight text-foreground">
                      {displayTitle}
                    </span>
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground" />
                  </div>
                  <div className="mt-0.5 flex max-w-full items-center gap-1.5 text-[11.5px] leading-tight text-muted-foreground">
                    {displayPhone && (
                      <span className="shrink-0 whitespace-nowrap font-mono text-foreground/80">
                        {displayPhone}
                      </span>
                    )}
                    {displayPhone && activeBmName && (
                      <span className="text-border">·</span>
                    )}
                    {activeBmName && (
                      <span className="inline-flex min-w-0 items-center gap-1 truncate">
                        <Building2 className="size-3 shrink-0 opacity-65" />
                        <span className="truncate">{activeBmName}</span>
                      </span>
                    )}
                  </div>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-80 border-border bg-popover"
                >
                  {bmGroups.map((group, gIdx) => (
                    <div key={group.bmName}>
                      {gIdx > 0 && <DropdownMenuSeparator />}
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          <Building2 className="size-3" />
                          <span className="truncate">{group.bmName}</span>
                        </DropdownMenuLabel>
                        {group.items.map((ch) => {
                          const selected = ch.id === activeConfigId;
                          const chHealth = healthByConfigId[ch.id];
                          const chQuality = chHealth
                            ? getQualityMeta(chHealth.quality_rating)
                            : null;
                          return (
                            <DropdownMenuItem
                              key={ch.id}
                              onClick={() => handleSelectChannel(ch.id)}
                              className="flex items-center justify-between gap-2 py-2 cursor-pointer"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={cn(
                                      'size-2 shrink-0 rounded-full',
                                      chQuality
                                        ? chQuality.dotClass
                                        : ch.status === 'connected'
                                          ? 'bg-emerald-500/70'
                                          : 'bg-muted-foreground/40',
                                    )}
                                  />
                                  <span className="truncate text-xs font-semibold text-foreground">
                                    {ch.label ||
                                      ch.display_phone ||
                                      ch.phone_number_id}
                                  </span>
                                  {ch.is_primary && (
                                    <span className="rounded bg-primary/10 px-1 py-0.5 text-[9.5px] font-medium text-primary">
                                      Principal
                                    </span>
                                  )}
                                </div>
                                {ch.display_phone && (
                                  <p className="pl-3.5 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                                    {ch.display_phone}
                                  </p>
                                )}
                              </div>
                              {selected && (
                                <Check className="size-3.5 shrink-0 text-primary" />
                              )}
                            </DropdownMenuItem>
                          );
                        })}
                      </DropdownMenuGroup>
                    </div>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-semibold leading-tight text-foreground">
                  {displayTitle}
                </span>
                <div className="mt-0.5 flex max-w-full items-center gap-1.5 text-[11.5px] leading-tight text-muted-foreground">
                  {displayPhone && (
                    <span className="shrink-0 whitespace-nowrap font-mono text-foreground/80">
                      {displayPhone}
                    </span>
                  )}
                  {displayPhone && activeBmName && (
                    <span className="text-border">·</span>
                  )}
                  {activeBmName && (
                    <span className="inline-flex min-w-0 items-center gap-1 truncate">
                      <Building2 className="size-3 shrink-0 opacity-65" />
                      <span className="truncate">{activeBmName}</span>
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right: Single-line Health + Status + Quota + Expand + Refresh */}
          <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap xl:shrink-0">
            {/* Escala Visual: Baixa | Média | Boa */}
            <div
              className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1 whitespace-nowrap"
              title={quality.description}
            >
              <Activity className="size-3.5 text-muted-foreground shrink-0" />
              <span className="text-xs text-muted-foreground">Saúde:</span>
              <div className="inline-flex items-center gap-0.5 rounded-md bg-background/80 p-0.5 border border-border/60">
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                    quality.level === 'low'
                      ? 'bg-red-500 text-white font-semibold shadow-2xs'
                      : 'text-muted-foreground/60',
                  )}
                >
                  Baixa
                </span>
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                    quality.level === 'medium'
                      ? 'bg-amber-500 text-white font-semibold shadow-2xs'
                      : 'text-muted-foreground/60',
                  )}
                >
                  Média
                </span>
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                    quality.level === 'good'
                      ? 'bg-emerald-500 text-white font-semibold shadow-2xs'
                      : 'text-muted-foreground/60',
                  )}
                >
                  Boa
                </span>
              </div>
            </div>

            {/* Status da Conexão */}
            <span
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap',
                statusMeta.className,
              )}
              title={`Status da linha na Meta: ${statusMeta.label}`}
            >
              <Wifi className="size-3.5 opacity-80 shrink-0" />
              <span
                className={cn(
                  'size-1.5 rounded-full shrink-0',
                  statusMeta.tone === 'ok'
                    ? 'bg-emerald-500'
                    : statusMeta.tone === 'warn'
                      ? 'bg-amber-500'
                      : 'bg-red-500',
                )}
              />
              {statusMeta.label}
            </span>

            {/* Limite Diário + Cota Disponível (24h) */}
            <div
              className="flex h-8 items-center gap-1.5 rounded-lg border border-primary/25 bg-primary/5 px-2.5 text-xs whitespace-nowrap"
              title={
                activeHealth?.quota && activeHealth.quota.dailyLimit > 0
                  ? `Limite diário: ${tierLabel} · ${activeHealth.quota.usedLast24h.toLocaleString('pt-BR')} usados nas últimas 24h`
                  : `Limite diário: ${tierLabel}`
              }
            >
              <Zap className="size-3.5 text-primary shrink-0" />
              <span className="font-bold text-foreground">{tierLabel}</span>
              {activeHealth?.quota && activeHealth.quota.dailyLimit > 0 && (
                <>
                  <span className="text-border">|</span>
                  <span className="text-muted-foreground">
                    Disp.:{' '}
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {activeHealth.quota.remainingToday.toLocaleString('pt-BR')}
                    </strong>
                    <span className="hidden 2xl:inline text-[11px]">
                      {' '}
                      ({activeHealth.quota.usedLast24h.toLocaleString('pt-BR')}{' '}
                      usados)
                    </span>
                  </span>
                </>
              )}
            </div>

            {/* Ver todas as BMs / números (recolhido por padrão) */}
            {canSwitch && (
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0',
                  showAll
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border bg-muted/20 text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
                title="Comparar saúde e limites de todas as BMs e números"
              >
                <Layers className="size-3.5 shrink-0" />
                <span>{showAll ? 'Recolher' : `Todas (${channels.length})`}</span>
                {showAll ? (
                  <ChevronUp className="size-3 shrink-0" />
                ) : (
                  <ChevronDown className="size-3 shrink-0" />
                )}
              </button>
            )}

            {/* Atualizar */}
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              title={
                showAll
                  ? 'Atualizar todas as linhas agora'
                  : 'Atualizar saúde desta linha agora'
              }
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/20 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={cn('size-3.5', refreshing && 'animate-spin')}
              />
            </button>
          </div>
        </div>
      )}

      {/* ================= EXPANDABLE ALL-BMs OVERVIEW ================= */}
      {canSwitch && showAll && (
        <div className="border-t border-border bg-muted/15 px-4 py-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Visão geral por BM ({bmGroups.length}{' '}
              {bmGroups.length === 1 ? 'BM' : 'BMs'} · {channels.length} números)
            </span>
            {loadingAll && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Loader2 className="size-3 animate-spin" />
                Consultando linhas na Meta...
              </span>
            )}
          </div>

          <div className="flex flex-col gap-3">
            {bmGroups.map((group) => (
              <div
                key={group.bmName}
                className="rounded-lg border border-border bg-card/80 overflow-hidden"
              >
                <div className="flex items-center justify-between border-b border-border/70 bg-muted/30 px-3 py-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                    <Building2 className="size-3.5 text-primary" />
                    {group.bmName}
                  </span>
                  <span className="text-[10.5px] text-muted-foreground">
                    {group.items.length}{' '}
                    {group.items.length === 1 ? 'número' : 'números'}
                  </span>
                </div>

                <div className="divide-y divide-border/60">
                  {group.items.map((ch) => {
                    const item = healthByConfigId[ch.id];
                    const isSelected = ch.id === activeConfigId;
                    const q = getQualityMeta(item?.quality_rating);
                    const st = formatPhoneStatus(item?.status);
                    const tier = formatMessagingTier(item?.messaging_limit_tier);

                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => handleSelectChannel(ch.id)}
                        className={cn(
                          'flex w-full flex-col gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between cursor-pointer',
                          isSelected && 'bg-primary/5',
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={cn(
                              'size-2 shrink-0 rounded-full',
                              item ? q.dotClass : 'bg-muted-foreground/40',
                            )}
                          />
                          <span className="truncate text-xs font-semibold text-foreground">
                            {ch.label || item?.verified_name || 'WhatsApp Oficial'}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {item?.display_phone_number || ch.display_phone || ''}
                          </span>
                          {ch.is_primary && (
                            <Badge
                              variant="outline"
                              className="border-primary/30 bg-primary/10 text-primary text-[9.5px] px-1.5 py-0"
                            >
                              Principal
                            </Badge>
                          )}
                          {isSelected && (
                            <Badge
                              variant="outline"
                              className="border-emerald-500/30 bg-emerald-500/10 text-emerald-500 text-[9.5px] px-1.5 py-0"
                            >
                              Selecionado
                            </Badge>
                          )}
                        </div>

                        {item === undefined ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                            <Loader2 className="size-3 animate-spin" />
                            Carregando...
                          </span>
                        ) : item === null ? (
                          <span className="text-[11px] text-muted-foreground">
                            Indisponível no momento
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold',
                                q.badgeClass,
                              )}
                            >
                              Saúde: {q.shortLabel}
                            </span>
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium',
                                st.className,
                              )}
                            >
                              {st.label}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-foreground">
                              <Zap className="size-3 text-primary" />
                              <strong>{tier}</strong>
                              {item.quota && item.quota.dailyLimit > 0 && (
                                <span className="text-muted-foreground">
                                  · Disp:{' '}
                                  <strong className="text-emerald-600 dark:text-emerald-400">
                                    {item.quota.remainingToday.toLocaleString(
                                      'pt-BR',
                                    )}
                                  </strong>
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
