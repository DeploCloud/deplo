"use client";

import * as React from "react";
import {
  Bot,
  Check,
  Fingerprint,
  KeyRound,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { Badge } from "@/components/ui/badge";
import { leavePage } from "@/components/apps/unsaved-changes-guard";
import { TeamAvatar, UserAvatar } from "@/components/shared/user-avatar";
import { CreateTeamDialog } from "@/components/teams/create-team-dialog";
import { useCanCreateTeam } from "@/components/teams/team-plan";
import { useFlatPathname, useRouter } from "@/lib/nav";
import { teamSwitchDestination } from "@/lib/team-switch";
import { withTeam } from "@/lib/team-path";
import { NAV } from "./nav-config/main-nav";
import { MOBILE_TABS } from "./nav-config/mobile-tabs";
import { canSee } from "./nav-config/nav-item";
import { SETTINGS_NAV } from "./nav-config/settings-nav";
import { useNavSections } from "./use-nav-sections";
import { useExtensionNav, useInstanceNav } from "./extension-pages";
import {
  Card,
  Label,
  NavRow,
  PhoneRow,
  Row,
  RowIcon,
  Text,
} from "./mobile-rows";
import { PhoneRows } from "./mobile-phone-section";
import type { PublicUser } from "@/lib/types/identity";
import type { TeamIdentity, TeamSummary } from "@/lib/types/team";

const IN_PILL = new Set(MOBILE_TABS.map((t) => t.href));

interface MorePanelProps {
  user: PublicUser;
  team: TeamIdentity;
  teams: TeamSummary[];
  capabilities: string[];
  isAdmin: boolean;
  hasSecondFactor: boolean;
  onClose: () => void;
}

// Everything the pill has no room for: account, teams, the other sections and settings.
export function MobileMorePanel({
  open,
  ...props
}: MorePanelProps & { open: boolean }) {
  return open ? <Panel {...props} /> : null;
}

function Panel({
  user,
  team,
  teams,
  capabilities,
  isAdmin,
  hasSecondFactor,
  onClose,
}: MorePanelProps) {
  const t = useTranslations("shell.more");
  const nav = useTranslations("shell.nav");
  const pathname = useFlatPathname();
  const router = useRouter();
  const [createOpen, setCreateOpen] = React.useState(false);
  const caps = new Set(capabilities);
  const here = useNavSections(capabilities, isAdmin);
  const extensionPages = useExtensionNav();
  const instancePages = useInstanceNav();
  const canCreateTeam = useCanCreateTeam();
  const inService = here.menu === "service" || here.menu === "service-settings";

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  function switchTo(target: TeamSummary) {
    if (target.id === team.id) return onClose();
    const dest = withTeam(teamSwitchDestination(pathname), target.slug);
    leavePage(() => router.replace(dest));
  }

  const workspace = NAV.flatMap((s) => s.items).filter(
    (i) => !IN_PILL.has(i.href) && canSee(i, caps, isAdmin),
  );
  const settings = SETTINGS_NAV.filter(
    (s) => !s.backLink && s.title !== "account",
  )
    .map((s) => ({
      key: s.title,
      title:
        s.title === "team"
          ? t("teamSettings")
          : s.title && nav(`section.${s.title}`),
      items: s.items.filter((i) => canSee(i, caps, isAdmin)),
    }))
    .filter((s) => s.items.length > 0);

  return (
    <nav
      aria-label={nav("label.more")}
      className="fixed inset-x-0 top-14 bottom-0 z-[35] overflow-y-auto overscroll-contain bg-background px-4 pb-[calc(max(12px,env(safe-area-inset-bottom))+96px)] md:hidden"
    >
      <h1 className="mt-5 text-[26px] leading-tight font-semibold tracking-tight">
        {nav("label.more")}
      </h1>

      {instancePages.length > 0 && (
        <Card className="mt-4">
          {instancePages.map((i) => (
            <NavRow key={i.href} item={i} onClick={onClose} />
          ))}
        </Card>
      )}

      <Card className="mt-4">
        <Row href="/settings/account" onClick={onClose}>
          <UserAvatar
            name={user.name}
            username={user.username}
            avatarUrl={user.avatarUrl}
            size="xl"
          />
          <Text title={user.name || user.username} sub={`@${user.username}`} />
        </Row>
        {caps.has("manage_mcp") && (
          <Row href="/settings/agents" onClick={onClose}>
            <RowIcon icon={Bot} />
            <Text title={nav("label.aiAgents")} />
          </Row>
        )}
        <Row href="/settings/security" onClick={onClose}>
          <RowIcon icon={Fingerprint} />
          <Text title={nav("label.security")} />
          {!hasSecondFactor && (
            <Badge variant="warning">{t("twoFactorOff")}</Badge>
          )}
        </Row>
        <Row href="/settings/tokens" onClick={onClose}>
          <RowIcon icon={KeyRound} />
          <Text title={nav("label.apiTokens")} />
        </Row>
        <Row href="/settings/preferences" onClick={onClose}>
          <RowIcon icon={SlidersHorizontal} />
          <Text title={nav("label.preferences")} />
        </Row>
      </Card>

      {inService && (
        <>
          <Label>{here.appSlug ? t("thisApp") : t("thisDatabase")}</Label>
          <Card>
            {here.sections
              .filter((sec) => !sec.backLink)
              .flatMap((sec) => sec.items)
              .map((i) => (
                <NavRow key={i.href} item={i} onClick={onClose} />
              ))}
          </Card>
        </>
      )}

      <Label>{nav("section.team")}</Label>
      <Card>
        {teams.map((other) => (
          <Row key={other.id} onClick={() => switchTo(other)}>
            <TeamAvatar
              name={other.name}
              avatarUrl={other.avatarUrl}
              size="lg"
            />
            <Text
              title={other.name}
              sub={t("members", { count: other.memberCount })}
            />
            {other.id === team.id && <Check className="size-5 shrink-0" />}
          </Row>
        ))}
        {canCreateTeam && (
          <Row onClick={() => setCreateOpen(true)}>
            <RowIcon icon={Plus} />
            <Text title={t("createTeam")} />
          </Row>
        )}
      </Card>

      {workspace.length > 0 && (
        <>
          <Label>{t("workspace")}</Label>
          <div className="grid grid-cols-2 gap-2.5">
            {workspace.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                onClick={onClose}
                className="flex h-14 items-center gap-2.5 rounded-lg border border-border bg-card px-3.5 font-medium"
              >
                <i.icon className="size-[19px] shrink-0 text-muted-foreground" />
                <span className="truncate">{nav(`label.${i.label}`)}</span>
              </Link>
            ))}
          </div>
        </>
      )}

      {extensionPages.length > 0 && (
        <>
          <Label>{nav("label.extensions")}</Label>
          <Card>
            {extensionPages.map((i) => (
              <NavRow key={i.href} item={i} onClick={onClose} />
            ))}
          </Card>
        </>
      )}

      {settings.map((s) => (
        <React.Fragment key={s.key}>
          <Label>{s.title}</Label>
          <Card>
            {s.items.map((i) => (
              <NavRow key={i.href} item={i} onClick={onClose} />
            ))}
          </Card>
        </React.Fragment>
      ))}

      <Label>{t("thisPhone")}</Label>
      <Card>
        <PhoneRows
          team={team}
          canManageAlerts={caps.has("manage_notifications")}
          Row={PhoneRow}
        />
      </Card>

      {canCreateTeam && (
        <CreateTeamDialog open={createOpen} onOpenChange={setCreateOpen} />
      )}
    </nav>
  );
}
