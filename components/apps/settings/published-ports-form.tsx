"use client";

import * as React from "react";
import { useTranslations, type createTranslator } from "next-intl";
import { ArrowUpRight, Cable, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import {
  MAX_PORT,
  MIN_USER_PORT,
  isValidExposePort,
} from "@/lib/databases/ports";
import { MAX_PUBLISHED_PORTS, type PublishedPort } from "@/lib/types/container";
import type { Messages } from "@/lib/i18n/catalog";

const SAVE = /* GraphQL */ `
  mutation ($id: ID!, $ports: [PublishedPortInput!]!) {
    setAppPorts(id: $id, ports: $ports) {
      id
    }
  }
`;

type Row = { id: string; published: string; target: string; protocol: string };

function toRows(ports: PublishedPort[]): Row[] {
  return ports.map((p) => ({
    id: p.id,
    published: String(p.published),
    target: String(p.target),
    protocol: p.protocol,
  }));
}

function problemOf(
  rows: Row[],
  t: ReturnType<typeof createTranslator<Messages, "appSettings.ports">>,
): string | null {
  const seen = new Set<string>();
  for (const r of rows) {
    const published = Number(r.published);
    const target = Number(r.target);
    if (!isValidExposePort(published))
      return t("publishedRange", { min: MIN_USER_PORT, max: MAX_PORT });
    if (!Number.isInteger(target) || target < 1 || target > MAX_PORT)
      return t("targetRange");
    const key = `${published}/${r.protocol}`;
    if (seen.has(key)) return t("duplicate", { port: published });
    seen.add(key);
  }
  return null;
}

export function PublishedPortsForm({
  appId,
  ports,
  canExposePorts,
  needsDedicatedIp,
}: {
  appId: string;
  ports: PublishedPort[];
  canExposePorts: boolean;
  needsDedicatedIp?: { upgradeUrl: string | null } | null;
}) {
  const t = useTranslations("appSettings.ports");
  const tr = useTranslations("teams.resources");
  const ta = useTranslations("appSettings");
  const tn = useTranslations("newApp.advanced");
  const tc = useTranslations("common");
  const draft = useSavedDraft(toRows(ports), {
    anchor: "published-ports",
    problem: (rows) => problemOf(rows, t),
    save: (rows) =>
      gqlAction(SAVE, {
        id: appId,
        ports: rows.map((r) => ({
          id: r.id,
          published: Number(r.published),
          target: Number(r.target),
          protocol: r.protocol,
        })),
      }),
  });
  const rows = draft.value;
  const setRows = draft.set;
  const full = rows.length >= MAX_PUBLISHED_PORTS;

  const addButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={!canExposePorts || full}
      onClick={() =>
        setRows((r) => [
          ...r,
          {
            id: `prt_${Math.random().toString(36).slice(2, 10)}`,
            published: "",
            target: "",
            protocol: "tcp",
          },
        ])
      }
    >
      {t("add")}
    </Button>
  );

  return (
    <FeatureRow
      id="published-ports"
      changed={draft.dirty}
      icon={Cable}
      title={t("title")}
      info={t("info")}
      docs="ports.published"
      description={t("description")}
      control={
        canExposePorts ? (
          addButton
        ) : needsDedicatedIp?.upgradeUrl ? (
          <Button asChild variant="outline" size="sm">
            <a
              href={needsDedicatedIp.upgradeUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ArrowUpRight className="size-4" />
              {tr("upgrade")}
            </a>
          </Button>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0}>{addButton}</span>
            </TooltipTrigger>
            <TooltipContent>
              {needsDedicatedIp ? t("needsDedicatedIp") : t("noPermission")}
            </TooltipContent>
          </Tooltip>
        )
      }
    >
      {needsDedicatedIp && !canExposePorts && (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("needsDedicatedIp")}
        </p>
      )}
      {rows.length > 0 && (
        <div className="mt-4 grid gap-3">
          {rows.map((row, i) => (
            <div key={row.id} className="flex items-end gap-2">
              <div className="grid flex-1 gap-2">
                {i === 0 && (
                  <label
                    className="text-sm font-medium"
                    htmlFor={`port-published-${row.id}`}
                  >
                    {t("hostPort")}
                  </label>
                )}
                <Input
                  id={`port-published-${row.id}`}
                  inputMode="numeric"
                  value={row.published}
                  placeholder={ta("example", { value: 16379 })}
                  disabled={!canExposePorts}
                  onChange={(e) =>
                    setRows((rs) =>
                      rs.map((r) =>
                        r.id === row.id
                          ? {
                              ...r,
                              published: e.target.value.replace(/[^0-9]/g, ""),
                            }
                          : r,
                      ),
                    )
                  }
                />
              </div>
              <div className="grid flex-1 gap-2">
                {i === 0 && (
                  <label
                    className="text-sm font-medium"
                    htmlFor={`port-target-${row.id}`}
                  >
                    {tn("containerPort")}
                  </label>
                )}
                <Input
                  id={`port-target-${row.id}`}
                  inputMode="numeric"
                  value={row.target}
                  placeholder={ta("example", { value: 6379 })}
                  disabled={!canExposePorts}
                  onChange={(e) =>
                    setRows((rs) =>
                      rs.map((r) =>
                        r.id === row.id
                          ? {
                              ...r,
                              target: e.target.value.replace(/[^0-9]/g, ""),
                            }
                          : r,
                      ),
                    )
                  }
                />
              </div>
              <div className="grid w-28 gap-2">
                {i === 0 && (
                  <span className="text-sm font-medium">{t("protocol")}</span>
                )}
                <Select
                  value={row.protocol}
                  disabled={!canExposePorts}
                  onValueChange={(v) =>
                    setRows((rs) =>
                      rs.map((r) =>
                        r.id === row.id ? { ...r, protocol: v } : r,
                      ),
                    )
                  }
                >
                  <SelectTrigger aria-label={t("protocol")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="tcp">TCP</SelectItem>
                    <SelectItem value="udp">UDP</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={tc("remove")}
                disabled={!canExposePorts}
                onClick={() =>
                  setRows((rs) => rs.filter((r) => r.id !== row.id))
                }
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}

          {draft.problem && (
            <p className="text-sm text-destructive">{draft.problem}</p>
          )}

          <p className="text-sm text-muted-foreground">
            {ta("appliedNextDeploy")}
          </p>
        </div>
      )}
    </FeatureRow>
  );
}
