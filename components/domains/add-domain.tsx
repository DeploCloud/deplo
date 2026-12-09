"use client";

import * as React from "react";
import { servicesOf } from "@/lib/deploy/compose-lint/document";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";
import { AnimatedHeight } from "@/components/shared/animated-height";
import {
  DomainConfigFields,
  initialDomainConfig,
  resolveDomainConfig,
  type DomainConfigState,
} from "@/components/domains/domain-config-fields";
import { usePendingCreate } from "@/components/shared/pending-create";
import { gqlAction } from "@/lib/graphql-client";
import { DomainNameField } from "./domain-name-field";
import { AutoDnsField } from "./auto-dns-field";
import { coveringZone } from "@/lib/dns-zone";
import { DocsLink } from "@/components/ui/docs-link";

export interface AddDomainApp {
  id: string;
  name: string;
  compose?: string | null;
  defaultPort?: number;
}

export interface AddDomainProps {
  project: AddDomainApp;
  suggestedDomain?: string;
  // Domains connected for automatic DNS that the viewer may use in this team.
  autoDnsZones?: string[];
}

export function AddDomain({
  project,
  suggestedDomain,
  autoDnsZones = [],
}: AddDomainProps) {
  const t = useTranslations("domains.add");
  const tc = useTranslations("domains.config.errors");
  const tCommon = useTranslations("common");
  const canManage = useAppCan("manage_domains");
  const [open, setOpen] = React.useState(false);
  const { create } = usePendingCreate();
  const [name, setName] = React.useState("");
  const [config, setConfig] = React.useState<DomainConfigState>(() =>
    initialDomainConfig(undefined, project.defaultPort),
  );
  const [wantsTunnel, setWantsTunnel] = React.useState(false);
  const zone = coveringZone(autoDnsZones, name);
  // In a connected zone Deplo makes the record, straight at the server by default.
  const autoDns = zone !== null;
  const tunnel = autoDns && wantsTunnel;

  const services = React.useMemo(
    () => Object.keys(servicesOf(project.compose ?? null) ?? {}),
    [project.compose],
  );

  function reset() {
    setName("");
    setConfig(initialDomainConfig(undefined, project.defaultPort));
    setWantsTunnel(false);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    const resolved = resolveDomainConfig(
      config,
      services.length > 0,
      name.trim(),
    );
    if (!resolved.ok) {
      toast.error(tc(resolved.error));
      return;
    }
    const typed = { name: name.trim(), config, tunnel };
    setOpen(false);
    reset();
    create(
      { label: typed.name, note: t("adding") },
      () =>
        gqlAction<{
          addDomain: { id: string; status: string };
        }>(
          `mutation AddDomain($appId: ID!, $name: String!, $config: DomainConfigInput) {
          addDomain(appId: $appId, name: $name, config: $config) { id status }
        }`,
          {
            appId: project.id,
            name: typed.name,
            config: {
              port: resolved.port,
              entrypoint: resolved.entrypoint ?? undefined,
              certProvider: resolved.certProvider,
              middlewares: resolved.middlewares,
              securityHeaders: resolved.securityHeaders,
              corsOrigins: resolved.corsOrigins,
              pathPrefix: resolved.pathPrefix,
              stripPrefix: resolved.stripPrefix,
              service: resolved.service,
              proxied: resolved.proxied,
              www: resolved.www,
              ...(typed.tunnel ? { tunnel: true } : {}),
            },
          },
        ),
      {
        onSuccess: (data) => {
          const status = data?.addDomain.status;
          if (typed.tunnel) toast.success(t("addedTunnel"));
          else if (zone)
            toast.success(
              status === "valid" ? t("addedAutoDnsLive") : t("addedAutoDns"),
            );
          else if (resolved.proxied) toast.success(t("addedProxied"));
          else if (status === "valid") toast.success(t("addedLive"));
          else if (status === "cloudflare") toast.success(t("addedCloudflare"));
          else if (status === "misconfigured")
            toast.warning(t("addedMisconfigured"));
          else toast.success(t("addedPending"));
        },
        onError: () => {
          setName(typed.name);
          setConfig(typed.config);
          setWantsTunnel(typed.tunnel);
          setOpen(true);
        },
      },
    );
  }

  if (!canManage) {
    return (
      <CapabilityTip cap="manage_domains">
        <Button size="sm" disabled>
          <Plus className="size-4" />
          {t("button")}
        </Button>
      </CapabilityTip>
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="size-4" />
          {t("button")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              name: project.name,
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="domains.overview" />
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <AnimatedHeight className="grid gap-4" scroll={false}>
            <div className="space-y-4">
              <DomainNameField
                id="domain-name"
                value={name}
                onChange={setName}
                suggestedDomain={suggestedDomain}
              />
              {autoDns && zone && (
                <AutoDnsField
                  id="add-domain-cf"
                  zone={zone}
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
                idPrefix="add-domain"
                hostname={name}
                pickCertificate
                tunnel={tunnel}
                autoDns={autoDns}
              />
            </div>
          </AnimatedHeight>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              {t("button")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
