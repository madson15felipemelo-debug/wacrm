"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  matchesContactFilters,
  normalizeConversations,
} from "@/lib/inbox/conversations";
import {
  INBOX_VIEWS,
  countViews,
  matchesView,
  type InboxView,
} from "@/lib/inbox/views";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import type { Conversation, ConversationStatus, Tag } from "@/types";
import {
  Search,
  ChevronDown,
  X,
  Inbox,
  User,
  UserX,
  Clock,
  CircleDot,
  Phone,
} from "lucide-react";
import {
  formatChannelName,
  type WhatsAppChannelSummary,
} from "@/lib/whatsapp/resolve-config";
import { formatDistanceToNow } from "date-fns";
import { dateLocale } from "@/lib/date-locale";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";

export type InboxFilter = ConversationStatus | "all";

interface ConversationListProps {
  activeConversationId: string | null;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: (conversations: Conversation[]) => void;
  resyncToken?: number;
  statusFilter?: InboxFilter;
  onStatusFilterChange?: (filter: InboxFilter) => void;
  channels?: WhatsAppChannelSummary[];
}

const STATUS_COLORS: Record<ConversationStatus, string> = {
  open: "bg-primary",
  pending: "bg-amber-500",
  closed: "bg-muted-foreground",
};

const VIEW_LABEL_KEYS: Record<InboxView, string> = {
  all: "viewAll",
  mine: "viewMine",
  unassigned: "viewUnassigned",
  awaiting: "viewAwaiting",
  unread: "viewUnread",
};

const VIEW_ICONS: Record<InboxView, React.ComponentType<{ className?: string }>> = {
  all: Inbox,
  mine: User,
  unassigned: UserX,
  awaiting: Clock,
  unread: CircleDot,
};

const VIEW_BADGE_ACCENTS: Record<InboxView, { active: string; inactive: string }> = {
  all: {
    active: "bg-primary-foreground/20 text-primary-foreground",
    inactive: "bg-background/90 text-foreground",
  },
  mine: {
    active: "bg-primary-foreground/20 text-primary-foreground",
    inactive: "bg-background/90 text-foreground",
  },
  unassigned: {
    active: "bg-primary-foreground/20 text-primary-foreground",
    inactive: "bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold",
  },
  awaiting: {
    active: "bg-primary-foreground/20 text-primary-foreground",
    inactive: "bg-rose-500/15 text-rose-600 dark:text-rose-400 font-bold",
  },
  unread: {
    active: "bg-primary-foreground/20 text-primary-foreground",
    inactive: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold",
  },
};

export function ConversationList({
  activeConversationId,
  onSelect,
  conversations,
  onConversationsLoaded,
  resyncToken = 0,
  statusFilter,
  onStatusFilterChange,
  channels = [],
}: ConversationListProps) {
  const t = useTranslations("Inbox.conversationList");
  
  const FILTER_OPTIONS: { label: string; value: InboxFilter }[] = useMemo(() => [
    { label: t("filterAll"), value: "all" },
    { label: t("filterOpen"), value: "open" },
    { label: t("filterPending"), value: "pending" },
    { label: t("filterClosed"), value: "closed" },
  ], [t]);

  const [search, setSearch] = useState("");
  const [internalFilter, setInternalFilter] = useState<InboxFilter>("all");
  const filter = statusFilter ?? internalFilter;
  const setFilter = useCallback(
    (next: InboxFilter) => {
      setInternalFilter(next);
      onStatusFilterChange?.(next);
    },
    [onStatusFilterChange]
  );
  const [view, setView] = useState<InboxView>("all");
  const { user } = useAuth();
  const currentUserId = user?.id ?? null;
  const [loading, setLoading] = useState(true);
  // Contact-based filters (issue #272). Tags use OR logic (a conversation
  // matches if its contact carries any selected tag), consistent with
  // Broadcast audience filtering. Company is an exact match on the field.
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);

  const scrollTrackRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkScroll = useCallback(() => {
    const el = scrollTrackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    checkScroll();
    window.addEventListener("resize", checkScroll);
    return () => window.removeEventListener("resize", checkScroll);
  }, [checkScroll]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY !== 0 && scrollTrackRef.current) {
      scrollTrackRef.current.scrollLeft += e.deltaY * 0.75;
      checkScroll();
    }
  };

  const handleViewChange = (v: InboxView, e?: React.MouseEvent<HTMLButtonElement>) => {
    setView(v);
    if (e?.currentTarget) {
      e.currentTarget.scrollIntoView({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });
    }
  };

  // Keep the latest callback in a ref so the fetch effect below can
  // have a stable, empty-dep identity. Previously the fetch useCallback
  // depended on `onConversationsLoaded`, which depends on the parent's
  // `deepLinkConvId` — so every URL change (including one the parent
  // triggered via router.replace after a click) caused a fresh
  // conversations fetch. That extra refetch was the trigger for the
  // deep-link auto-select running a second time and wiping the active
  // thread's messages.
  // Mutation lives in an effect (not render) per React 19's refs rule;
  // the fetch runs once on mount so it's fine to read the slightly
  // older value — the very next render updates the ref for any
  // subsequent async completion.
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select(CONVERSATION_SELECT)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });

      if (cancelled) return;

      if (error) {
        // Supabase errors have non-enumerable properties — log fields explicitly
        console.error("Failed to fetch conversations:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        setLoading(false);
        return;
      }

      const normalized = normalizeConversations(data ?? []);
      const staleClosedIds = normalized
        .filter(
          (c) =>
            c.status !== "closed" &&
            typeof c.last_message_text === "string" &&
            c.last_message_text.startsWith("Seu atendimento foi finalizado"),
        )
        .map((c) => c.id);

      if (staleClosedIds.length > 0) {
        void supabase
          .from("conversations")
          .update({ status: "closed", unread_count: 0 })
          .in("id", staleClosedIds);
      }

      const reconciled = normalized.map((c) =>
        staleClosedIds.includes(c.id)
          ? { ...c, status: "closed" as const, unread_count: 0 }
          : c,
      );

      onConversationsLoadedRef.current(reconciled);
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // `resyncToken` is included so the parent can force a refetch when
    // the realtime channel reconnects or the tab regains focus — catches
    // up on any events sent while the WS was disconnected or throttled.
  }, [resyncToken]);

  // Tag definitions for the filter picker — loaded once so labels/colours
  // stay stable regardless of which conversations happen to be loaded.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("tags").select("*").order("name");
      if (!cancelled && data) setTags(data as Tag[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Company options are derived from the loaded conversations — there's no
  // separate companies table, and only companies with a live conversation
  // are worth offering as an inbox filter.
  const companies = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const co = c.contact?.company?.trim();
      if (co) set.add(co);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const [selectedChannelId, setSelectedChannelId] = useState<string>("all");

  const channelById = useMemo(() => {
    const map = new Map<string, WhatsAppChannelSummary>();
    for (const ch of channels) map.set(ch.id, ch);
    return map;
  }, [channels]);

  const tagsById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const viewCounts = useMemo(
    () => countViews(conversations, currentUserId),
    [conversations, currentUserId]
  );

  const filtered = useMemo(() => {
    const showClosed = filter === "closed";
    let result = conversations.filter((c) =>
      matchesView(c, view, currentUserId, showClosed)
    );

    if (filter === "closed") {
      result = result.filter((c) => c.status === "closed");
    } else if (filter !== "all") {
      result = result.filter((c) => c.status === filter);
    } else {
      result = result.filter((c) => c.status !== "closed");
    }

    // Hide empty ghost threads (0 messages, no timestamp — e.g. legacy reaction-only
    // rows) from active views unless the user is explicitly searching.
    if (!search.trim() && filter !== "closed") {
      result = result.filter(
        (c) =>
          Boolean(c.last_message_at) ||
          Boolean(c.last_message_text) ||
          (c.unread_count ?? 0) > 0,
      );
    }

    // Contact-based filters (tags via OR logic, exact company match).
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, {
          tagIds: selectedTagIds,
          company: selectedCompany,
        })
      );
    }

    if (selectedChannelId !== "all" && channels.length > 1) {
      const primaryId = channels.find((ch) => ch.is_primary)?.id ?? channels[0]?.id;
      result = result.filter((c) => {
        const effectiveId = c.whatsapp_config_id ?? primaryId;
        return effectiveId === selectedChannelId;
      });
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? "";
        const phone = c.contact?.phone?.toLowerCase() ?? "";
        const lastMsg = c.last_message_text?.toLowerCase() ?? "";
        return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
      });
    }

    return result;
  }, [conversations, view, currentUserId, filter, search, selectedTagIds, selectedCompany, selectedChannelId, channels]);

  const toggleTag = useCallback((id: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  }, []);

  const clearContactFilters = useCallback(() => {
    setSelectedTagIds([]);
    setSelectedCompany(null);
  }, []);

  const hasContactFilters = selectedTagIds.length > 0 || selectedCompany !== null;

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearch(e.target.value);
    },
    []
  );

  const handleSelect = useCallback(
    (conv: Conversation) => {
      onSelect(conv);
    },
    [onSelect]
  );

  const activeFilter = FILTER_OPTIONS.find((o) => o.value === filter);

  return (
    // w-full on mobile so the list occupies the whole viewport when it's
    // the single pane showing; fixed 320px on desktop where it shares the
    // row with the thread + contact sidebar.
    <div className="flex h-full w-full flex-col border-r border-border bg-card lg:w-80">
      {/* Search + Filter */}
      <div className="space-y-2.5 border-b border-border p-3">
        {/* Queue views with live counters (organized horizontal track) */}
        <div className="relative -mx-1">
          {canScrollLeft && (
            <div className="pointer-events-none absolute left-0 top-0 bottom-0 z-10 w-6 bg-gradient-to-r from-card via-card/80 to-transparent" />
          )}

          <div
            ref={scrollTrackRef}
            onScroll={checkScroll}
            onWheel={handleWheel}
            className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden scroll-smooth px-1 py-0.5"
          >
            {INBOX_VIEWS.map((v) => {
              const Icon = VIEW_ICONS[v];
              const isCurrent = view === v;
              const count = viewCounts[v];
              const hasCount = count > 0;
              const accent = VIEW_BADGE_ACCENTS[v];

              return (
                <button
                  key={v}
                  type="button"
                  onClick={(e) => handleViewChange(v, e)}
                  className={cn(
                    "shrink-0 inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-all duration-150 cursor-pointer select-none",
                    isCurrent
                      ? "bg-primary text-primary-foreground shadow-xs shadow-primary/25 font-semibold"
                      : "bg-muted/70 hover:bg-muted text-muted-foreground hover:text-foreground border border-border/50"
                  )}
                >
                  <Icon
                    className={cn(
                      "h-3 w-3 shrink-0",
                      isCurrent ? "text-primary-foreground" : "text-muted-foreground"
                    )}
                  />
                  <span>{t(VIEW_LABEL_KEYS[v])}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.2 text-[10px] transition-colors",
                      isCurrent
                        ? accent.active
                        : hasCount
                          ? accent.inactive
                          : "bg-background/40 text-muted-foreground/70"
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {canScrollRight && (
            <div className="pointer-events-none absolute right-0 top-0 bottom-0 z-10 w-6 bg-gradient-to-l from-card via-card/80 to-transparent" />
          )}
        </div>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={handleSearchChange}
            placeholder={t("searchPlaceholder")}
            className="border-border bg-muted pl-9 text-sm text-foreground placeholder-muted-foreground focus:border-primary/50"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex items-center justify-center h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground rounded-md hover:bg-muted">
                {activeFilter?.label ?? t("filterAll")}
                <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover"
            >
              {FILTER_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  className={cn(
                    "text-sm",
                    filter === opt.value
                      ? "text-primary"
                      : "text-popover-foreground"
                  )}
                >
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {channels.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted cursor-pointer",
                  selectedChannelId !== "all"
                    ? "text-primary font-medium"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Phone className="h-3 w-3" />
                <span className="max-w-[110px] truncate">
                  {selectedChannelId === "all"
                    ? "Todas linhas"
                    : formatChannelName(channelById.get(selectedChannelId))}
                </span>
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-border bg-popover"
              >
                <DropdownMenuItem
                  onClick={() => setSelectedChannelId("all")}
                  className={cn(
                    "text-xs",
                    selectedChannelId === "all"
                      ? "text-primary font-semibold"
                      : "text-popover-foreground"
                  )}
                >
                  Todas as linhas ({channels.length})
                </DropdownMenuItem>
                {channels.map((ch) => (
                  <DropdownMenuItem
                    key={ch.id}
                    onClick={() => setSelectedChannelId(ch.id)}
                    className={cn(
                      "text-xs",
                      selectedChannelId === ch.id
                        ? "text-primary font-semibold"
                        : "text-popover-foreground"
                    )}
                  >
                    <span className="truncate">{formatChannelName(ch)}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {tags.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedTagIds.length > 0
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {t("tags")}
                {selectedTagIds.length > 0 && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                    {selectedTagIds.length}
                  </span>
                )}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                {tags.map((t) => (
                  <DropdownMenuCheckboxItem
                    key={t.id}
                    checked={selectedTagIds.includes(t.id)}
                    onCheckedChange={() => toggleTag(t.id)}
                    className="text-sm text-popover-foreground"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {companies.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex max-w-40 items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedCompany
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span className="truncate">{selectedCompany ?? t("company")}</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                <DropdownMenuItem
                  onClick={() => setSelectedCompany(null)}
                  className={cn(
                    "text-sm",
                    selectedCompany === null
                      ? "text-primary"
                      : "text-popover-foreground"
                  )}
                >
                  {t("allCompanies")}
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem
                    key={co}
                    onClick={() => setSelectedCompany(co)}
                    className={cn(
                      "text-sm",
                      selectedCompany === co
                        ? "text-primary"
                        : "text-popover-foreground"
                    )}
                  >
                    <span className="truncate">{co}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {hasContactFilters && (
          <div className="flex flex-wrap items-center gap-1">
            {selectedTagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleTag(id)}
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tag?.color ?? "var(--muted-foreground)" }}
                  />
                  <span className="max-w-24 truncate">{tag?.name ?? t("tags")}</span>
                  <X className="h-3 w-3" />
                </button>
              );
            })}
            {selectedCompany && (
              <button
                onClick={() => setSelectedCompany(null)}
                className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
              >
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              onClick={clearContactFilters}
              className="px-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {t("clearAll")}
            </button>
          </div>
        )}
      </div>

      {/* Conversation Items.
          `min-h-0` is load-bearing: a flex child defaults to
          min-height:auto, so without it this ScrollArea grows to fit
          every conversation instead of shrinking to the remaining
          space — the list then overflows and gets clipped by the
          parent's overflow-hidden with no scrollbar (issue #229). */}
      <ScrollArea className="min-h-0 flex-1">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm text-muted-foreground">{t("noConversations")}</p>
          </div>
        ) : (
          <div className="flex flex-col">
            {filtered.map((conv) => {
              const chLabel =
                channels.length > 1
                  ? formatChannelName(
                      (conv.whatsapp_config_id
                        ? channelById.get(conv.whatsapp_config_id)
                        : undefined) ?? channels[0]
                    )
                  : null;
              return (
                <ConversationItem
                  key={conv.id}
                  conversation={conv}
                  isActive={conv.id === activeConversationId}
                  onSelect={handleSelect}
                  channelLabel={chLabel}
                  t={t}
                />
              );
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

interface ConversationItemProps {
  conversation: Conversation;
  isActive: boolean;
  onSelect: (conversation: Conversation) => void;
  channelLabel?: string | null;
  t: ReturnType<typeof useTranslations>;
}

function tagSortWeight(name: string): number {
  const n = name.trim().toLowerCase();
  if (n.includes("quente")) return 0;
  if (n.includes("morno")) return 1;
  if (n.includes("frio")) return 2;
  return 10;
}

function ConversationItem({
  conversation,
  isActive,
  onSelect,
  channelLabel,
  t,
}: ConversationItemProps) {
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || t("unknown");
  const initials = displayName.charAt(0).toUpperCase();
  const sortedTags = useMemo(() => {
    const raw = contact?.tags ?? [];
    if (raw.length <= 1) return raw;
    return [...raw].sort((a, b) => {
      const wa = tagSortWeight(a.name);
      const wb = tagSortWeight(b.name);
      if (wa !== wb) return wa - wb;
      return a.name.localeCompare(b.name);
    });
  }, [contact?.tags]);
  const visibleTags = sortedTags.slice(0, 3);
  const extraTagCount = Math.max(0, sortedTags.length - visibleTags.length);

  const handleClick = useCallback(() => {
    onSelect(conversation);
  }, [onSelect, conversation]);

  const timeAgo = conversation.last_message_at
    ? formatDistanceToNow(new Date(conversation.last_message_at), {
        addSuffix: false,
        locale: dateLocale,
      })
    : "";

  return (
    <button
      onClick={handleClick}
      className={cn(
        "flex w-full items-start gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/50",
        isActive && "border-l-2 border-primary bg-muted/70"
      )}
    >
      {/* Avatar */}
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-foreground">
        {contact?.avatar_url ? (
          <img
            src={contact.avatar_url}
            alt={displayName}
            className="h-10 w-10 rounded-full object-cover"
          />
        ) : (
          initials
        )}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium text-foreground">
            {displayName}
          </span>
          <span className="shrink-0 text-[10px] text-muted-foreground">{timeAgo}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className="truncate text-xs text-muted-foreground">
            {conversation.last_message_text || t("noMessagesYet")}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {conversation.unread_count > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                {conversation.unread_count}
              </span>
            )}
            <span
              className={cn(
                "h-2 w-2 rounded-full transition-colors duration-500 ease-out",
                STATUS_COLORS[conversation.status],
                // Only the "open" (unattended) state pulses — once a reply
                // moves it to pending/closed, the ring stops and it settles
                // into a solid dot, reading as "this one's been handled."
                conversation.status === "open" && "luma-pulse-ring"
              )}
              title={conversation.status}
            />
          </div>
        </div>
        {(conversation.campaign || channelLabel || visibleTags.length > 0) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {visibleTags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex max-w-[140px] items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none"
                style={{
                  backgroundColor: `${tag.color}1F`,
                  borderColor: `${tag.color}55`,
                  color: tag.color,
                }}
                title={tag.name}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="truncate">{tag.name}</span>
              </span>
            ))}
            {extraTagCount > 0 && (
              <span className="inline-flex items-center rounded-full border border-border bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
                +{extraTagCount}
              </span>
            )}
            {channelLabel && (
              <span className="inline-flex items-center gap-1 rounded border border-border bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                <Phone className="h-2.5 w-2.5 opacity-70" />
                {channelLabel}
              </span>
            )}
            {conversation.campaign && (
              <span className="inline-flex items-center rounded border border-primary/20 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                {conversation.campaign.name}
              </span>
            )}
          </div>
        )}
      </div>
    </button>
  );
}
