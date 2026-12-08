"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import {
  Bell,
  Bot,
  ChevronRight,
  FileSpreadsheet,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Radio,
  Settings as SettingsIcon,
  User,
  Users,
  UsersRound,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";

interface SectionConfig {
  href: string;
  key: string;
  icon: LucideIcon;
}

const SECTIONS: SectionConfig[] = [
  { href: "/dashboard", key: "dashboard", icon: LayoutDashboard },
  { href: "/inbox", key: "inbox", icon: MessageSquare },
  { href: "/notifications", key: "notifications", icon: Bell },
  { href: "/contacts", key: "contacts", icon: Users },
  { href: "/pipelines", key: "pipelines", icon: GitBranch },
  { href: "/broadcasts", key: "broadcasts", icon: Radio },
  { href: "/distribution", key: "distribution", icon: UsersRound },
  { href: "/automations", key: "automations", icon: Zap },
  { href: "/flows", key: "flows", icon: Workflow },
  { href: "/agents", key: "agents", icon: Bot },
  { href: "/reports", key: "reports", icon: FileSpreadsheet },
  { href: "/settings", key: "settings", icon: SettingsIcon },
];

function resolveHeaderRoute(pathname: string): {
  section: SectionConfig;
  subpageKey: string | null;
} {
  const section =
    SECTIONS.find((s) => pathname === s.href) ??
    SECTIONS.find((s) => pathname.startsWith(`${s.href}/`)) ??
    SECTIONS[0];

  let subpageKey: string | null = null;
  if (pathname === "/broadcasts/new") {
    subpageKey = "newBroadcast";
  } else if (/^\/broadcasts\/[^/]+/.test(pathname)) {
    subpageKey = "broadcastDetail";
  } else if (pathname === "/automations/new") {
    subpageKey = "newAutomation";
  } else if (/^\/automations\/[^/]+\/edit/.test(pathname)) {
    subpageKey = "editAutomation";
  } else if (/^\/automations\/[^/]+\/logs/.test(pathname)) {
    subpageKey = "automationLogs";
  } else if (/^\/flows\/[^/]+\/runs/.test(pathname)) {
    subpageKey = "flowRuns";
  } else if (/^\/flows\/[^/]+/.test(pathname)) {
    subpageKey = "flowEditor";
  }

  return { section, subpageKey };
}

interface HeaderProps {
  /** Wired to the shell's drawer state. Used only on mobile — the
   *  hamburger button is hidden on lg+. */
  onOpenSidebar?: () => void;
}

/**
 * LUMA top bar.
 *
 * Frosted 60px strip between the workspace and the shell's top edge:
 * contextual section icon, clean title/subtitle or clickable breadcrumb
 * on the left (brand lives exclusively in the sidebar); mode toggle and
 * account menu on the right.
 */
export function Header({ onOpenSidebar }: HeaderProps) {
  const t = useTranslations("Header");
  const pathname = usePathname();
  const { profile, isOwner, signOut } = useAuth();
  const { section, subpageKey } = resolveHeaderRoute(pathname);
  const SectionIcon = section.icon;

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <header className="luma-header relative z-20 flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-border px-4 lg:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        {/* Hamburger — mobile only. 44×44 hit target per Apple HIG. */}
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label={t("openMenu")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Contextual section icon pill */}
        <span
          aria-hidden
          className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/15 sm:inline-flex"
        >
          <SectionIcon className="h-3.5 w-3.5" />
        </span>

        {/* Contextual title + subtitle or clickable breadcrumb on subpages */}
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-2.5"
        >
          {subpageKey ? (
            <>
              <Link
                href={section.href}
                className="shrink-0 text-[13.5px] leading-none font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {t(section.key as string)}
              </Link>
              <ChevronRight
                aria-hidden
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50"
              />
              <h1 className="truncate text-[14.5px] leading-none font-semibold tracking-tight text-foreground">
                {t(`subpages.${subpageKey}` as string)}
              </h1>
            </>
          ) : (
            <>
              <h1 className="shrink-0 text-[15px] leading-none font-semibold tracking-tight text-foreground">
                {t(section.key as string)}
              </h1>
              <span
                aria-hidden
                className="hidden h-3.5 w-px shrink-0 bg-border md:inline-block"
              />
              <span className="hidden truncate text-[12.5px] leading-none text-muted-foreground md:inline">
                {t(`subtitles.${section.key}` as string)}
              </span>
            </>
          )}
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <ModeToggle />

        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center gap-2 rounded-full p-1 transition-colors hover:bg-muted focus:bg-muted focus:outline-none data-popup-open:bg-muted sm:gap-2.5 sm:pr-3"
            aria-label={t("openAccountMenu")}
          >
            <Avatar className="size-8 ring-1 ring-primary/25">
              {profile?.avatar_url ? (
                <AvatarImage
                  src={profile.avatar_url}
                  alt={profile.full_name ?? t("defaultAvatar")}
                />
              ) : null}
              <AvatarFallback className="bg-primary-soft-2 text-sm font-medium text-primary">
                {initial}
              </AvatarFallback>
            </Avatar>
            <span className="hidden text-[13px] font-semibold text-foreground sm:inline">
              {profile?.full_name ?? t("defaultUser")}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            className="min-w-56 bg-popover text-popover-foreground shadow-pop ring-border"
          >
            <div className="px-2 py-1.5">
              <p className="truncate text-sm font-medium text-foreground">
                {profile?.full_name ?? t("defaultUser")}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {profile?.email ?? ""}
              </p>
            </div>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              render={
                <Link
                  href="/settings?tab=profile"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <User className="size-4" />
              {t("menuProfile")}
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <Link
                  href={isOwner ? "/settings?tab=whatsapp" : "/settings"}
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <SettingsIcon className="size-4" />
              {t("menuSettings")}
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              onClick={signOut}
              className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
            >
              <LogOut className="size-4" />
              {t("menuSignOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
