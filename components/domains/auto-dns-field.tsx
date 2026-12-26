"use client";

import { useTranslations } from "next-intl";
import { CloudflareIcon } from "@/components/shared/service-icons";
import { DocsLink } from "@/components/ui/docs-link";
import { FieldLabel } from "@/components/ui/info-tip";
import { Switch } from "@/components/ui/switch";

/** Says Deplo keeps this name's DNS record, and how Cloudflare serves it: straight, proxied or through a tunnel. */
export function AutoDnsField({
  id,
  zone,
  tunnel,
  onTunnel,
  proxied,
  onProxied,
}: {
  id: string;
  zone: string;
  tunnel: boolean;
  onTunnel: (on: boolean) => void;
  proxied: boolean;
  onProxied: (on: boolean) => void;
}) {
  const t = useTranslations("domains.autoDns");
  return (
    <div className="space-y-2 rounded-xl border border-[#f38020]/40 bg-[#f38020]/5 px-3 py-2">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <CloudflareIcon className="size-3.5 shrink-0 text-[#f38020]" />
        <span>
          {t.rich("manages", {
            zone,
            mono: (c) => <span className="font-mono text-foreground">{c}</span>,
          })}{" "}
          <DocsLink topic="domains.automaticDnsAdd" />
        </span>
      </p>
      <div className="flex items-center justify-between gap-3">
        <FieldLabel
          htmlFor={`${id}-tunnel`}
          className="cursor-pointer font-normal"
          info={t("tunnelInfo")}
          docs="domains.automaticDnsTunnel"
        >
          {t("tunnel")}
        </FieldLabel>
        <Switch
          id={`${id}-tunnel`}
          checked={tunnel}
          onCheckedChange={onTunnel}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <FieldLabel
          htmlFor={`${id}-proxied`}
          className="cursor-pointer font-normal"
          info={t("proxyInfo")}
          docs="domains.automaticDnsProxy"
        >
          {t("proxy")}
        </FieldLabel>
        <Switch
          id={`${id}-proxied`}
          checked={tunnel || proxied}
          disabled={tunnel}
          onCheckedChange={onProxied}
        />
      </div>
    </div>
  );
}
