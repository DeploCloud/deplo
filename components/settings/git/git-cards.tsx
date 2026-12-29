"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  MoreHorizontal,
  Pencil,
  Plug,
  Trash2,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { GitProviderMark } from "@/components/shared/brand-icons";
import { GitAccessNotice } from "@/components/shared/git-access-notice";
import type { GitConnectionDTO } from "@/lib/data/git/connections";
import type { GithubAppAccessDTO, GithubAppDTO } from "@/lib/data/git/github";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";
import { ReaderTime } from "@/components/shared/reader-time";

export function HostCard({
  provider,
  title,
  href,
  subtitle,
  menu,
  children,
  loading = false,
}: {
  provider: string;
  title: string;
  href: string;
  subtitle: string;
  menu: React.ReactNode;
  children?: React.ReactNode;
  loading?: boolean;
}) {
  const t = useTranslations("integrations.git");
  const ts = useTranslations("shared");
  return (
    <Card className="p-4" inert={loading || undefined}>
      <div className="flex items-start gap-3">
        {loading ? (
          <Skeleton className="size-10 shrink-0 rounded-lg" />
        ) : (
          <GitProviderMark provider={provider} className="size-10" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            <Bone loading={loading}>{title}</Bone>
          </p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            <Bone loading={loading}>{subtitle}</Bone>
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mr-1 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label={ts("actionsFor", { name: title })}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem asChild>
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                {t("manage")}
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {children}
    </Card>
  );
}

export function GithubAppCard({
  app,
  access,
  onRemove,
}: {
  app: GithubAppDTO;
  access?: GithubAppAccessDTO;
  onRemove: () => void;
}) {
  const t = useTranslations("integrations.git");
  const tc = useTranslations("common");
  return (
    <HostCard
      provider="github"
      title={app.name}
      href={app.htmlUrl}
      subtitle={t("installations", { count: app.installations.length })}
      menu={
        <DropdownMenuItem variant="destructive" onSelect={onRemove}>
          <Trash2 className="size-4" />
          {tc("remove")}
        </DropdownMenuItem>
      }
    >
      {access && access.missing.length > 0 && (
        <GitAccessNotice
          className="mt-3"
          heading={t("appMissingAccess")}
          items={access.missing}
          fix={{ href: access.settingsUrl, label: t("updateOnGithub") }}
        />
      )}

      {app.installations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {app.installations.map((inst) => (
            <Badge key={inst.id} variant="secondary" className="gap-1.5">
              <CheckCircle2 className="size-3 text-[var(--success)]" />
              {inst.accountLogin}
            </Badge>
          ))}
        </div>
      )}
    </HostCard>
  );
}

export function ConnectionCard({
  conn,
  testing,
  onTest,
  onEdit,
  onRemove,
}: {
  conn: GitConnectionDTO;
  testing: boolean;
  onTest: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations("integrations.git");
  const f = useFormats();
  const tc = useTranslations("common");
  return (
    <HostCard
      provider={conn.provider}
      title={conn.label}
      href={conn.baseUrl}
      subtitle={
        conn.baseUrl.replace(/^https?:\/\//, "") +
        (conn.accountLogin ? ` · ${conn.accountLogin}` : "") +
        (conn.appCount > 0 ? ` · ${t("apps", { count: conn.appCount })}` : "")
      }
      menu={
        <>
          {conn.hasApi && (
            <DropdownMenuItem onSelect={onTest} disabled={testing}>
              {testing ? (
                <Spinner className="size-4" />
              ) : (
                <Plug className="size-4" />
              )}
              {t("test")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil className="size-4" />
            {t("edit")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onRemove}>
            <Trash2 className="size-4" />
            {tc("remove")}
          </DropdownMenuItem>
        </>
      }
    >
      {conn.health === "failing" ? (
        <div className="mt-3 rounded-xl border border-destructive/30 bg-destructive-wash p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium">
            <AlertTriangle className="size-3.5 text-destructive" />
            {t("failing")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {conn.healthError || t("failingFallback")}
          </p>
          <Button size="sm" className="mt-2" onClick={onEdit}>
            {t("replaceToken")}
          </Button>
        </div>
      ) : conn.missingAccess.length > 0 ? (
        <GitAccessNotice
          className="mt-3"
          heading={t("tokenMissingAccess", { name: conn.label })}
          items={conn.missingAccess}
          note={t("tokenMissingNote")}
          fix={{ label: t("replaceToken"), onClick: onEdit }}
        />
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1.5">
            <CheckCircle2 className="size-3 text-[var(--success)]" />
            {conn.lastCheckedAt
              ? t("checked", { when: f.timeAgo(conn.lastCheckedAt) })
              : t("connected")}
          </Badge>
          {conn.tokenExpiresAt && (
            <Badge variant="muted">
              <ReaderTime>
                {t("tokenExpires", { date: f.date(conn.tokenExpiresAt) })}
              </ReaderTime>
            </Badge>
          )}
          {conn.allowPrivateEndpoint && (
            <Badge variant="muted">{t("ownNetwork")}</Badge>
          )}
        </div>
      )}
    </HostCard>
  );
}
