"use client";

import { useLocale, useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import {
  LogOut,
  User as UserIcon,
  Fingerprint,
  KeyRound,
  BookOpen,
  ExternalLink,
  Info,
  SlidersHorizontal,
  LifeBuoy,
  Shield,
  ScrollText,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UserAvatar } from "@/components/shared/user-avatar";
import { DiscordIcon, GitHubIcon } from "@/components/shared/brand-icons";
import { gqlAction } from "@/lib/graphql-client";
import { DISCORD_URL, GITHUB_URL } from "@/lib/links";
import { docsUrl } from "@/lib/docs";
import { useBrand } from "@/components/brand/brand-provider";
import type { PublicUser } from "@/lib/types/identity";
import { stopPushHere } from "./pwa";
import type { NavLabel } from "./nav-config/nav-item";

const ACCOUNT_LINKS: {
  href: string;
  icon: typeof UserIcon;
  label: NavLabel;
}[] = [
  { href: "/settings/account", icon: UserIcon, label: "account" },
  { href: "/settings/security", icon: Fingerprint, label: "security" },
  { href: "/settings/tokens", icon: KeyRound, label: "apiTokens" },
  {
    href: "/settings/preferences",
    icon: SlidersHorizontal,
    label: "preferences",
  },
];

const EXTERNAL_LINKS = [
  { href: null, icon: BookOpen, label: "docs" },
  { href: DISCORD_URL, icon: DiscordIcon, label: "discord" },
  { href: GITHUB_URL, icon: GitHubIcon, label: "github" },
] as const;

// The instance's own pages (DEP-298), shown once set under Platform, Branding.
const BRAND_LINKS = [
  { key: "support", icon: LifeBuoy },
  { key: "privacy", icon: Shield },
  { key: "terms", icon: ScrollText },
] as const;

export function UserMenu({
  user,
  settings = true,
}: {
  user: PublicUser;
  // Settings live under a team: a person in none has nowhere to open them.
  settings?: boolean;
}) {
  const t = useTranslations("shell.userMenu");
  const tb = useTranslations("shell.brandLinks");
  const brand = useBrand();
  const locale = useLocale();
  const nav = useTranslations("shell.nav");
  async function handleLogout() {
    stopPushHere();
    await gqlAction(`mutation { logout }`);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the signed-out session's cached pages
    window.location.assign("/login");
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:grid max-md:size-11 max-md:place-items-center"
          aria-label={t("label")}
        >
          <UserAvatar
            name={user.name}
            username={user.username}
            avatarUrl={user.avatarUrl}
            size="lg"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {settings ? (
          <>
            <DropdownMenuItem asChild className="gap-3 py-2">
              <Link href="/settings/account" className="cursor-pointer">
                <Who user={user} />
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {ACCOUNT_LINKS.map(({ href, icon: Icon, label }) => (
              <DropdownMenuItem key={href} asChild>
                <Link href={href} className="cursor-pointer">
                  <Icon className="size-4" />
                  {nav(`label.${label}`)}
                </Link>
              </DropdownMenuItem>
            ))}
          </>
        ) : (
          <DropdownMenuLabel className="flex items-center gap-3 py-2">
            <Who user={user} />
          </DropdownMenuLabel>
        )}
        <DropdownMenuSeparator />
        {[
          ...EXTERNAL_LINKS.filter(({ href }) =>
            href ? !brand.whiteLabeled : brand.docsLinks,
          ).map(({ href, icon, label }) => ({ href, icon, text: t(label) })),
          ...BRAND_LINKS.flatMap(({ key, icon }) => {
            const href = brand[`${key}Url`];
            return href ? [{ href, icon, text: tb(key) }] : [];
          }),
        ].map(({ href, icon: Icon, text }) => (
          <DropdownMenuItem key={text} asChild>
            <a
              href={href ?? docsUrl("docs.home", locale)}
              target="_blank"
              rel="noreferrer"
              className="cursor-pointer"
            >
              <Icon className="size-4" />
              {text}
              <ExternalLink className="ml-auto size-4 text-muted-foreground" />
            </a>
          </DropdownMenuItem>
        ))}
        {settings && user.isInstanceAdmin && (
          <DropdownMenuItem asChild>
            <Link
              href="/settings/platform?view=about"
              className="cursor-pointer"
            >
              <Info className="size-4" />
              {t("about", { product: "Deplo" })}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          className="cursor-pointer"
          onSelect={(e) => {
            e.preventDefault();
            void handleLogout();
          }}
        >
          <LogOut className="size-4" />
          {t("logOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Who({ user }: { user: PublicUser }) {
  return (
    <>
      <UserAvatar
        name={user.name}
        username={user.username}
        avatarUrl={user.avatarUrl}
        size="xl"
      />
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium text-foreground">
          {user.name || user.username}
        </span>
        <span className="truncate text-xs font-normal text-muted-foreground">
          @{user.username}
        </span>
      </div>
    </>
  );
}
