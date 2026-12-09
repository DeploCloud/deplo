"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { servicesOf } from "@/lib/deploy/compose-lint/document";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Star,
  Trash2,
  ExternalLink,
  RefreshCw,
  Network,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import { TableCell, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { RowActions } from "@/components/shared/row-actions";
import { cn } from "@/lib/utils";
import { domainRoutingWarning } from "@/lib/domain-issues";
import { dnsRecordsFor } from "@/lib/host-address";
import { DomainNameField } from "./domain-name-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { CopyButton } from "@/components/shared/copy-button";
import { CloudflareIcon } from "@/components/shared/brand-icons";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  DomainConfigFields,
  initialDomainConfig,
  resolveDomainConfig,
  type DomainConfigState,
} from "@/components/domains/domain-config-fields";
import {
  OptimisticList,
  useOptimisticRow,
} from "@/components/shared/optimistic-list";
import { gqlAction } from "@/lib/graphql-client";
import { useAppCan } from "@/components/apps/app-capabilities";
import { deriveWwwRedirect } from "@/lib/www-redirect";
import type { Domain } from "@/lib/types/domain";
import type { StrayRecord } from "@/lib/deploy/cloudflare";
import { DocsLink } from "@/components/ui/docs-link";
import { DomainBadges } from "./domain-badges";
import { AutoDnsField } from "./auto-dns-field";
import { coveringZone } from "@/lib/dns-zone";
import { Spinner } from "@/components/ui/spinner";

type Row = Domain & {
  serviceName: string;
  appSlug: string;
  autoDns?: boolean;
};

export const DOMAIN_SORT = {
  domain: (d: Row) => `${d.name}${d.pathPrefix ?? ""}`,
  container: (d: Row) => (d.service ?? "").trim() || d.serviceName,
  status: (d: Row) =>
    d.proxied && d.status !== "valid" ? "cloudflare" : d.status,
};

// Keyed here, not in the page: keys don't survive the RSC boundary, so a row could never hide.
const ROW =
  "max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:px-3 max-md:py-3 max-md:[&>td]:p-0";

export function DomainRows({
  domains,
  strays = {},
  siblings = domains,
  ...rest
}: {
  domains: Row[];
  strays?: Record<string, StrayRecord>;
} & Omit<React.ComponentProps<typeof DomainRow>, "domain" | "stray">) {
  return (
    <OptimisticList>
      {domains.map((d) => (
        <DomainRow
          key={d.id}
          domain={d}
          siblings={siblings}
          stray={strays[d.id] ?? null}
          {...rest}
        />
      ))}
    </OptimisticList>
  );
}

function AddressChip({ value }: { value: string }) {
  return (
    <>
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
        {value}
      </code>
      <CopyButton value={value} className="size-6" />
    </>
  );
}

export function DomainRow({
  domain,
  compose,
  isCompose,
  showContainer,
  serverIp,
  serverIpv6,
  suggestedDomain,
  stray,
  siblings = [],
  autoDnsZones = [],
}: {
  domain: Row;
  /** Domains connected for automatic DNS that the viewer may use in this team. */
  autoDnsZones?: string[];
  siblings?: { name: string; redirectTo?: string | null }[];
  compose?: string | null;
  isCompose: boolean;
  showContainer: boolean;
  serverIp?: string | null;
  serverIpv6?: string | null;
  suggestedDomain?: string;
  stray?: StrayRecord | null;
}) {
  const t = useTranslations("domains.row");
  const tc = useTranslations("domains.config.errors");
  const tr = useTranslations("domains.routing");
  const tCommon = useTranslations("common");
  const b = (c: React.ReactNode) => (
    <span className="font-medium text-foreground">{c}</span>
  );
  const mono = (c: React.ReactNode) => (
    <span className="font-mono text-foreground">{c}</span>
  );
  const records = dnsRecordsFor(serverIp, serverIpv6);
  const strayTarget =
    records.find((r) => r.type === stray?.type)?.value ?? null;
  const router = useRouter();
  const canManage = useAppCan("manage_domains");
  const [pending, startTransition] = React.useTransition();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const { hide, restore } = useOptimisticRow(domain.id);
  const [editOpen, setEditOpen] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const services = React.useMemo(
    () => Object.keys(servicesOf(compose ?? null) ?? {}),
    [compose],
  );

  const service = (domain.service ?? "").trim();
  const container = service || `deplo-${domain.appSlug}`;
  const issue = domainRoutingWarning(domain, isCompose, services);
  const routingWarning = issue && tr(issue.key, { service: issue.service });

  const www = React.useMemo(
    () => deriveWwwRedirect(domain.name, siblings),
    [domain.name, siblings],
  );

  const [name, setName] = React.useState(domain.name);
  // A record someone turned orange in Cloudflare by hand still opens as proxied.
  const edited = () =>
    initialDomainConfig(
      domain.autoDns && domain.status === "cloudflare"
        ? { ...domain, proxied: true }
        : domain,
      undefined,
      www,
    );
  const [config, setConfig] = React.useState<DomainConfigState>(edited);
  const [wantsTunnel, setWantsTunnel] = React.useState(domain.tunnel === true);
  // The record Deplo keeps (or makes for a new name) follows the tunnel and proxy switches.
  const renamed = name.trim().toLowerCase() !== domain.name;
  const zone = coveringZone(autoDnsZones, name);
  const autoDns = renamed ? zone !== null : domain.autoDns === true;
  const tunnel = autoDns && wantsTunnel;

  const effectiveProvider = domain.certProvider ?? "letsencrypt";
  const scheme =
    domain.proxied || effectiveProvider !== "none" ? "https" : "http";
  const cloudflare = domain.status === "cloudflare";
  const proxied = cloudflare || Boolean(domain.proxied);
  // The detection belongs to the saved name: a renamed domain is checked afresh.
  const cloudflareDetected =
    cloudflare && name.trim().toLowerCase() === domain.name;

  function call(
    fn: () => Promise<{ ok: boolean; error?: string; data?: string }>,
    ok: string,
  ) {
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(res.data ?? ok);
        router.refresh();
      } else toast.error(res.error);
    });
  }

  const canSetPrimary =
    !pending && canManage && domain.status !== "misconfigured";
  function setPrimary() {
    call(
      () =>
        gqlAction<{ setPrimaryDomain: boolean }, undefined>(
          `mutation($id: ID!) { setPrimaryDomain(id: $id) }`,
          { id: domain.id },
          () => undefined,
        ),
      t("setPrimary"),
    );
  }

  function openEdit() {
    setName(domain.name);
    setConfig(edited());
    setWantsTunnel(domain.tunnel === true);
    setEditOpen(true);
  }

  function onSubmitEdit(e: React.FormEvent) {
    e.preventDefault();
    saveEdit();
  }

  function saveEdit() {
    const trimmedName = name.trim();
    if (trimmedName.length < 3) {
      toast.error(t("enterValidName"));
      return;
    }
    const resolved = resolveDomainConfig(
      config,
      services.length > 0,
      trimmedName,
    );
    if (!resolved.ok) {
      toast.error(tc(resolved.error));
      return;
    }
    setEditOpen(false);
    startTransition(async () => {
      const res = await gqlAction<{
        updateDomain: { id: string; status: string };
      }>(
        `mutation($id: ID!, $patch: DomainPatchInput!) {
          updateDomain(id: $id, patch: $patch) { id status }
        }`,
        {
          id: domain.id,
          patch: {
            name: trimmedName,
            port: resolved.port,
            entrypoint: resolved.entrypoint,
            certProvider: resolved.certProvider,
            middlewares: resolved.middlewares,
            securityHeaders: resolved.securityHeaders,
            corsOrigins: resolved.corsOrigins,
            pathPrefix: resolved.pathPrefix,
            stripPrefix: resolved.stripPrefix,
            service: resolved.service,
            proxied: resolved.proxied,
            tunnel,
            www: resolved.www,
          },
        },
      );
      if (res.ok) {
        const status = res.data?.updateDomain.status;
        if (trimmedName === domain.name || status === "valid")
          toast.success(t("updated"));
        else if (status === "cloudflare") toast.success(t("updatedCloudflare"));
        else if (resolved.proxied) toast.success(t("updatedProxied"));
        else if (status === "misconfigured")
          toast.warning(t("updatedMisconfigured"));
        else toast.warning(t("updatedPending"));
      } else {
        setEditOpen(true);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  function verify() {
    setVerifying(true);
    startTransition(async () => {
      try {
        await runVerify();
      } finally {
        setVerifying(false);
      }
    });
  }

  async function runVerify() {
    const res = await gqlAction<{
      verifyDomain: { id: string; status: string };
    }>(
      /* GraphQL */ `
        mutation ($id: ID!) {
          verifyDomain(id: $id) {
            id
            status
          }
        }
      `,
      { id: domain.id },
    );
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    const status = res.data?.verifyDomain.status;
    if (status === "valid") toast.success(t("verified"));
    else if (domain.proxied) toast.success(t("reapplied"));
    else if (status === "cloudflare") toast.success(t("verifyCloudflare"));
    else if (status === "misconfigured")
      toast.warning(t("verifyMisconfigured"));
    else toast.warning(t("verifyPending"));
    router.refresh();
  }

  return (
    <TableRow className={ROW}>
      <TableCell className="max-md:basis-full">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`${scheme}://${domain.name}${domain.pathPrefix ?? ""}`}
            target="_blank"
            rel="noopener noreferrer"
            className="group/visit inline-flex cursor-pointer items-center gap-1.5 font-medium hover:underline"
          >
            {domain.name}
            <ExternalLink className="size-3.5 shrink-0 text-muted-foreground group-hover/visit:text-foreground" />
          </a>
          <DomainBadges
            domain={domain}
            effectiveProvider={effectiveProvider}
            cloudflare={cloudflare}
          />
        </div>
        {!proxied &&
          (domain.status === "misconfigured" ||
            domain.status === "pending") && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <TriangleAlert className="size-3.5 shrink-0 text-[var(--warning,#d97706)]" />
              {domain.ssl && (
                <span className="order-last">{t("keepsAnswering")}</span>
              )}
              <DocsLink
                topic="troubleshooting.dns"
                label={t("whatToDo")}
                className="order-last"
              />
              {stray ? (
                <>
                  <span>
                    {t.rich("stray", {
                      type: stray.type,
                      address: stray.address,
                      b,
                      mono,
                    })}{" "}
                    {strayTarget ? t("strayPointAt") : t("strayRemove")}
                  </span>
                  {strayTarget && (
                    <>
                      <AddressChip value={strayTarget} />
                      <span>{t("strayOrRemove")}</span>
                    </>
                  )}
                </>
              ) : records.length > 0 ? (
                <>
                  <span>
                    {domain.status === "pending"
                      ? t("notResolving")
                      : t("notPointing")}{" "}
                    {t.rich("addRecord", {
                      type: records[0].type,
                      name: domain.name,
                      b,
                      mono,
                    })}
                  </span>
                  <AddressChip value={records[0].value} />
                  {records[1] && (
                    <>
                      <span>
                        {t.rich("andRecord", { type: records[1].type, b })}
                      </span>
                      <AddressChip value={records[1].value} />
                    </>
                  )}
                  <span>{t("theServer")}</span>
                </>
              ) : (
                <span>
                  {domain.status === "pending"
                    ? t("notResolving")
                    : t("notPointing")}{" "}
                  {t.rich("pointA", { b })}
                </span>
              )}
              {domain.status === "misconfigured" && (
                <span>{t.rich("orBehindProxy", { b })}</span>
              )}
            </div>
          )}
      </TableCell>
      {showContainer && (
        <TableCell className="w-56 max-md:basis-full">
          {routingWarning ? (
            <SimpleTooltip content={routingWarning}>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <TriangleAlert className="size-3.5 shrink-0 text-[var(--warning,#d97706)]" />
                {service || t("notSet")}
              </span>
            </SimpleTooltip>
          ) : (
            <SimpleTooltip
              content={
                service
                  ? t("composeService", { service, slug: domain.appSlug })
                  : t("singleContainer")
              }
            >
              <span className="font-mono text-xs text-muted-foreground">
                {container}
              </span>
            </SimpleTooltip>
          )}
        </TableCell>
      )}
      <TableCell>
        <span className="flex items-center gap-1">
          <StatusBadge
            status={
              domain.proxied && domain.status !== "valid"
                ? "cloudflare"
                : domain.status
            }
          />
          {domain.status !== "valid" && (
            <SimpleTooltip content={t("checkAgain")}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("verifyAria", { name: domain.name })}
                onClick={verify}
                disabled={pending || !canManage}
              >
                <Spinner
                  icon={RefreshCw}
                  spinning={verifying}
                  className="size-3.5"
                />
              </Button>
            </SimpleTooltip>
          )}
        </span>
      </TableCell>
      <TableCell className="text-right max-md:ml-auto">
        <RowActions
          title={domain.name}
          actions={[
            !domain.primary &&
              !domain.redirectTo && {
                label: t("setPrimary"),
                icon: Star,
                disabled: !canSetPrimary,
                onSelect: setPrimary,
              },
            {
              label: t("edit"),
              icon: Pencil,
              disabled: !canManage,
              onSelect: () => openEdit(),
            },
            {
              label: t("remove"),
              icon: Trash2,
              destructive: true,
              disabled: !canManage,
              onSelect: () => setConfirmOpen(true),
            },
          ]}
        >
          <div className="flex items-center justify-end gap-1">
            {!domain.primary && !domain.redirectTo && (
              <SimpleTooltip content={t("makeCanonical")}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("setPrimaryAria", { name: domain.name })}
                  onClick={setPrimary}
                  disabled={!canSetPrimary}
                >
                  <Star className="size-4" />
                </Button>
              </SimpleTooltip>
            )}
            <SimpleTooltip content={t("removeTip")}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("removeAria", { name: domain.name })}
                onClick={() => setConfirmOpen(true)}
                disabled={!canManage}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="size-4" />
              </Button>
            </SimpleTooltip>
            <SimpleTooltip content={t("editTip")}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("editAria", { name: domain.name })}
                onClick={() => openEdit()}
                disabled={!canManage}
              >
                <Pencil className="size-4" />
              </Button>
            </SimpleTooltip>
          </div>
        </RowActions>
        <ConfirmAction
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t("removeTitle")}
          description={t.rich("removeDescription", {
            name: domain.name,
            strong: (c) => <strong>{c}</strong>,
          })}
          confirmLabel={t("removeConfirm")}
          successMessage={t("removed")}
          optimistic
          onConfirm={async () => {
            hide();
            const res = await gqlAction<{ removeDomain: boolean }>(
              `mutation($id: ID!) { removeDomain(id: $id) }`,
              { id: domain.id },
            );
            if (!res.ok) restore();
            router.refresh();
            return res;
          }}
        />
        <Dialog open={editOpen} onOpenChange={setEditOpen}>
          <DialogContent className="text-left">
            <DialogHeader>
              <DialogTitle>{t("editTitle")}</DialogTitle>
              <DialogDescription>
                {t.rich("editDescription", {
                  name: domain.serviceName,
                  b: (c) => <span className="font-medium">{c}</span>,
                })}
              </DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" onSubmit={onSubmitEdit}>
              <div className="space-y-4">
                <DomainNameField
                  id={`edit-name-${domain.id}`}
                  value={name}
                  onChange={setName}
                  suggestedDomain={suggestedDomain}
                  disabled={pending || !canManage}
                />
                {autoDns && (
                  <AutoDnsField
                    id={`edit-${domain.id}-cf`}
                    zone={zone ?? "Cloudflare"}
                    tunnel={tunnel}
                    onTunnel={setWantsTunnel}
                    proxied={config.proxied}
                    onProxied={(on) => setConfig({ ...config, proxied: on })}
                  />
                )}
                <DomainConfigFields
                  state={config}
                  onChange={setConfig}
                  services={services}
                  idPrefix={`edit-${domain.id}`}
                  proxied={cloudflareDetected}
                  hostname={name}
                  serverIp={serverIp}
                  tunnel={tunnel}
                  autoDns={autoDns}
                />
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setEditOpen(false)}
                  disabled={pending}
                >
                  {tCommon("cancel")}
                </Button>
                <Button type="submit" disabled={pending || !name.trim()}>
                  <span className="grid place-items-center">
                    <span
                      className={cn(
                        "col-start-1 row-start-1",
                        pending && "invisible",
                      )}
                    >
                      {t("saveChanges")}
                    </span>
                    {pending && (
                      <Spinner className="col-start-1 row-start-1 size-4" />
                    )}
                  </span>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </TableCell>
    </TableRow>
  );
}

// A primary domain's row while the tab loads, shaped like the common case: a port, a provider
// chip and a status still being checked.
export function DomainRowSkeleton() {
  const t = useTranslations("domains.row");
  const tb = useTranslations("domains.badges");
  const noOpActions = [
    { label: t("edit"), icon: Pencil, disabled: true },
    { label: t("remove"), icon: Trash2, destructive: true, disabled: true },
  ];
  return (
    <TableRow className={ROW}>
      <TableCell className="max-md:basis-full">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Bone>web-app.example.com</Bone>
            <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
          </span>
          <Bone box>
            <Badge variant="secondary" className="gap-1">
              <Star className="size-3" />
              {tb("primary")}
            </Badge>
          </Bone>
          <Bone box>
            <Badge variant="outline" className="gap-1 font-mono">
              <Network className="size-3" />
              :3000
            </Badge>
          </Bone>
          <Bone box>
            <Badge variant="outline" className="gap-1">
              <CloudflareIcon className="size-3" />
              Cloudflare
            </Badge>
          </Bone>
        </div>
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1">
          <Bone box>
            <StatusBadge status="cloudflare" />
          </Bone>
          <Bone box>
            <Button variant="ghost" size="icon-sm" disabled>
              <RefreshCw className="size-3.5" />
            </Button>
          </Bone>
        </span>
      </TableCell>
      <TableCell className="text-right max-md:ml-auto">
        <RowActions title={t("skeletonTitle")} actions={noOpActions}>
          <div className="flex items-center justify-end gap-1">
            {[Trash2, Pencil].map((Icon, i) => (
              <Bone box key={i}>
                <Button variant="ghost" size="icon-sm" disabled>
                  <Icon className="size-4" />
                </Button>
              </Bone>
            ))}
          </div>
        </RowActions>
      </TableCell>
    </TableRow>
  );
}
