"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { CloudflareIcon } from "@/components/shared/service-icons";
import { PanelAddressDialog } from "@/components/settings/panel-address-dialog";
import { CLOUDFLARE_TOKEN_URL } from "@/lib/cloudflare/token-url";
import { gqlAction } from "@/lib/graphql-client";
import { tookDespiteRestart } from "@/lib/http/proxy-restart";
import type { ActionResult } from "@/lib/result";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { hostPart } from "./panel-address-card";
import { SettingItem } from "./setting-item";
import { usePanelMoved } from "./use-panel-moved";

export type PanelTunnel = {
  enabled: boolean;
  hostname: string | null;
  status: "healthy" | "degraded" | "down" | "inactive" | "unknown" | null;
  connections: number;
  error: string | null;
  unavailable: string | null;
  backupUrl: string | null;
  warning: string | null;
};

const FIELDS =
  "enabled hostname status connections error unavailable backupUrl warning";

type Pending =
  { kind: "on"; host: string; token: string } | { kind: "off"; host: string };

const readTunnel = () =>
  gqlAction<{ panelTunnel: PanelTunnel }, PanelTunnel | null>(
    `mutation PanelTunnel { panelTunnel { ${FIELDS} } }`,
    undefined,
    (d) => d.panelTunnel,
  );

export function PanelTunnelCard({ settings }: { settings: InstanceSettings }) {
  const t = useTranslations("platform.tunnel");
  const ta = useTranslations("platform.access");
  const tc = useTranslations("common");
  const ts = useTranslations("shared.status");
  const router = useRouter();
  const moved = usePanelMoved();
  const [tunnel, setTunnel] = React.useState<PanelTunnel | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);
  const [pending, setPending] = React.useState<Pending | null>(null);
  // What the confirm last showed, so its text holds still while it closes.
  const [shown, setShown] = React.useState<Pending | null>(null);
  if (pending && pending !== shown) setShown(pending);
  const view = pending ?? shown;

  React.useEffect(() => {
    void (async () => {
      const res = await readTunnel();
      setLoading(false);
      if (res.ok) setTunnel(res.data ?? null);
      else setFailed(res.error);
    })();
  }, []);

  const on = tunnel ? tunnel.enabled : !!settings.panelTunnelHostname;
  const proxyRestarts = {
    severity: "minor" as const,
    text: ta("proxyRestarts"),
  };
  const hostname = tunnel?.hostname ?? settings.panelTunnelHostname;
  const connected =
    !!tunnel && (tunnel.status === "healthy" || tunnel.connections > 0);

  async function settle(
    res: ActionResult<PanelTunnel | null>,
    host: string,
    carried: string | null,
  ): Promise<ActionResult<unknown>> {
    let next = res.ok ? (res.data ?? null) : null;
    const took = await tookDespiteRestart(res, async () => {
      const now = await readTunnel();
      next = (now.ok && now.data) || null;
      return !!next && (next.enabled ? next.hostname : null) === carried;
    });
    // Lost for good is this tab's old address going away, not a refusal.
    if (!res.ok && !took && (!res.lost || next)) return res;
    if (next) setTunnel(next);
    if (next?.warning) toast.warning(next.warning);
    moved(`https://${host}`);
    router.refresh();
    return { ok: true };
  }

  async function turnOn(host: string, token: string) {
    return settle(
      await gqlAction<{ setPanelTunnel: PanelTunnel }, PanelTunnel | null>(
        `mutation SetPanelTunnel($hostname: String!, $apiToken: String) {
          setPanelTunnel(hostname: $hostname, apiToken: $apiToken) { ${FIELDS} }
        }`,
        { hostname: host, apiToken: token || null },
        (d) => d.setPanelTunnel,
      ),
      host,
      host,
    );
  }

  async function turnOff(host: string) {
    return settle(
      await gqlAction<{ disablePanelTunnel: PanelTunnel }, PanelTunnel | null>(
        `mutation DisablePanelTunnel($url: String) {
          disablePanelTunnel(url: $url) { ${FIELDS} }
        }`,
        { url: `https://${host}` },
        (d) => d.disablePanelTunnel,
      ),
      host,
      null,
    );
  }

  return (
    <SettingItem
      icon={CloudflareIcon}
      title={ta("tunnel")}
      htmlFor="panel-tunnel"
      info={t("info")}
      docs="panel.tunnel"
      badge={
        !loading &&
        !(on && !tunnel) &&
        (!on ? (
          <Badge variant="muted">{tc("off")}</Badge>
        ) : connected ? (
          <Badge variant="muted">{ts("connected")}</Badge>
        ) : (
          <Badge variant="warning">{t("notConnected")}</Badge>
        ))
      }
      description={
        <TunnelStatus
          tunnel={tunnel}
          loading={loading}
          hostname={hostname}
          failed={failed}
        />
      }
      control={
        <Switch
          id="panel-tunnel"
          checked={on}
          disabled={loading || (!on && !!tunnel?.unavailable)}
          onCheckedChange={(next) =>
            next ? setEditing(true) : setLeaving(true)
          }
          aria-label={ta("tunnel")}
        />
      }
    >
      {on && hostname && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm">https://{hostname}</span>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            {ta("changeAddress")}
          </Button>
        </div>
      )}

      <TunnelSetupDialog
        open={editing}
        onOpenChange={setEditing}
        current={on ? hostname : null}
        onContinue={(host, token) => {
          setEditing(false);
          setPending({ kind: "on", host, token });
        }}
      />
      <TunnelOffDialog
        open={leaving}
        onOpenChange={setLeaving}
        backupUrl={tunnel?.backupUrl ?? null}
        onContinue={(host) => {
          setLeaving(false);
          setPending({ kind: "off", host });
        }}
      />
      <PanelAddressDialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        url={view ? `https://${view.host}` : ""}
        title={
          view?.kind === "off"
            ? ta("moveTo", { url: `https://${view.host}` })
            : ta("serveAt", { url: `https://${view?.host ?? ""}` })
        }
        unchangedDescription={t("unchanged")}
        confirmLabel={
          view?.kind === "off"
            ? t("turnOff")
            : on
              ? ta("changeAddress")
              : t("turnOn")
        }
        notes={
          view?.kind === "off"
            ? [
                { severity: "manual" as const, text: t("noteOffReach") },
                { severity: "minor" as const, text: t("noteOffDeletes") },
                proxyRestarts,
              ]
            : [
                {
                  severity: "minor" as const,
                  text: t("noteOnCreates", {
                    host: view?.host ?? t("theAddress"),
                  }),
                },
                proxyRestarts,
              ]
        }
        onConfirm={() =>
          view?.kind === "off"
            ? turnOff(view.host)
            : turnOn(view?.host ?? "", view?.kind === "on" ? view.token : "")
        }
      />
    </SettingItem>
  );
}

function TunnelStatus({
  tunnel,
  loading,
  hostname,
  failed,
}: {
  tunnel: PanelTunnel | null;
  loading: boolean;
  hostname: string | null;
  failed: string | null;
}) {
  const t = useTranslations("platform.tunnel");
  if (loading) return " ";
  if (!tunnel && failed) return failed;
  if (!tunnel?.enabled) {
    if (tunnel?.unavailable) return tunnel.unavailable;
    return t("idle");
  }
  if (tunnel.status === "unknown") return tunnel.error ?? t("unknown");
  if (tunnel.status === "healthy" || tunnel.connections > 0)
    return t("healthy", { host: String(hostname) });
  return <span className="text-[var(--warning)]">{t("down")}</span>;
}

function HostInput({
  id,
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-sm text-muted-foreground select-none">
        https://
      </span>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(hostPart(e.target.value))}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        className="w-full pl-[calc(0.75rem_+_8ch)] font-mono text-sm"
      />
    </div>
  );
}

function TunnelSetupDialog({
  open,
  onOpenChange,
  current,
  onContinue,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  current: string | null;
  onContinue: (host: string, token: string) => void;
}) {
  const t = useTranslations("platform.tunnel.setup");
  const ta = useTranslations("platform.access");
  const tc = useTranslations("common");
  const [host, setHost] = React.useState(current ?? "");
  const [token, setToken] = React.useState("");
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setHost(current ?? "");
      setToken("");
    }
  }

  const ready = !!host.trim() && (!!token.trim() || !!current);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {current ? t("titleChange") : t("titleNew")}
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) onContinue(host.trim(), token.trim());
          }}
        >
          <div className="space-y-4">
            <div className="space-y-2">
              <FieldLabel htmlFor="panel-tunnel-host" info={t("hostInfo")}>
                {ta("address")}
              </FieldLabel>
              <HostInput
                id="panel-tunnel-host"
                value={host}
                onChange={setHost}
                placeholder="deplo.example.com"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="panel-tunnel-token" info={t("tokenInfo")}>
                {t("token")}
              </FieldLabel>
              <Input
                id="panel-tunnel-token"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={current ? t("keepToken") : ""}
                autoComplete="off"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {t.rich("tokenNeeds", {
                  link: (c) => (
                    <a
                      href={CLOUDFLARE_TOKEN_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      {c}
                    </a>
                  ),
                })}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!ready}>
              {tc("continue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TunnelOffDialog({
  open,
  onOpenChange,
  backupUrl,
  onContinue,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  backupUrl: string | null;
  onContinue: (host: string) => void;
}) {
  const t = useTranslations("platform.tunnel.off");
  const tc = useTranslations("common");
  const [host, setHost] = React.useState("");
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setHost(backupUrl ? hostPart(backupUrl) : "");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              strong: (c) => <strong>{c}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (host.trim()) onContinue(host.trim());
          }}
        >
          <div className="space-y-2">
            <FieldLabel htmlFor="panel-tunnel-off-host" info={t("hostInfo")}>
              {t("hostLabel")}
            </FieldLabel>
            <HostInput
              id="panel-tunnel-off-host"
              value={host}
              onChange={setHost}
              placeholder="deplo.example.com"
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!host.trim()}>
              {tc("continue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
