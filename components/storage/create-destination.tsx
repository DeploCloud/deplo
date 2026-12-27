"use client";

import * as React from "react";
import { Cloud, Plus, Server } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { BetaChip } from "@/components/shared/beta-chip";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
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
import { useRouter } from "@/lib/nav";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { usePendingCreate } from "@/components/shared/pending-create";
import { useServerChoice } from "@/components/teams/team-plan";
import { gqlAction } from "@/lib/graphql-client";
import { KindCard } from "@/components/shared/kind-card";
import { firstLine } from "@/components/storage/destination-actions";
import { offerRecoveryKey } from "@/components/storage/recovery-key";
import { useBrand } from "@/components/brand/brand-provider";
import { S3_ARGS_ALLOWED, validateS3Args } from "@/lib/backups/s3-args";
import type { DestinationKind, S3Provider } from "@/lib/types/backup";

// minio and other carry a description, not a product name: backups.create.providers.
const PROVIDERS: { id: S3Provider; name?: string; endpointHint: string }[] = [
  {
    id: "aws",
    name: "Amazon S3",
    endpointHint: "https://s3.us-east-1.amazonaws.com",
  },
  {
    id: "cloudflare-r2",
    name: "Cloudflare R2",
    endpointHint: "https://<account>.r2.cloudflarestorage.com",
  },
  {
    id: "backblaze-b2",
    name: "Backblaze B2",
    endpointHint: "https://s3.us-west-001.backblazeb2.com",
  },
  {
    id: "digitalocean",
    name: "DigitalOcean Spaces",
    endpointHint: "https://fra1.digitaloceanspaces.com",
  },
  {
    id: "wasabi",
    name: "Wasabi",
    endpointHint: "https://s3.eu-central-1.wasabisys.com",
  },
  { id: "minio", endpointHint: "https://minio.example.com" },
  { id: "other", endpointHint: "https://..." },
];

// "https://..." is a placeholder, not a URL: it used to be saved as an unusable destination.
function endpointOrHint(typed: string, hint: string): string {
  const value = typed.trim() || hint;
  return value.includes("...") ? "" : value;
}

export interface DestinationServerOption {
  id: string;
  name: string;
  storageOnly: boolean;
  isDeploHost: boolean;
}

const EMPTY_S3 = {
  endpoint: "",
  region: "auto",
  bucket: "",
  accessKey: "",
  secretKey: "",
};

export function DestinationKindPicker({
  kind,
  onChange,
}: {
  kind: DestinationKind;
  onChange: (kind: DestinationKind) => void;
}) {
  const t = useTranslations("backups.create");
  if (!useServerChoice()) return null;
  return (
    <div
      role="radiogroup"
      aria-label={t("type")}
      className="grid grid-cols-2 gap-3"
    >
      <KindCard
        selected={kind === "server"}
        onSelect={() => onChange("server")}
        icon={<Server className="size-4" />}
        title={t("server")}
        caption={t("serverCaption")}
        badge={<BetaChip />}
      />
      <KindCard
        selected={kind === "s3"}
        onSelect={() => onChange("s3")}
        icon={<Cloud className="size-4" />}
        title={t("s3")}
        caption={t("s3Caption")}
      />
    </div>
  );
}

/** Tested as it is added, so a wrong key is seen now and not at the first nightly backup. */
async function testNew(id: string, unreachable: string) {
  const res = await gqlAction<{
    testDestination: { report: { ok: boolean; error: string } };
  }>(
    `mutation($id: ID!) { testDestination(id: $id) { report { ok error } } }`,
    { id },
  );
  const report = res.ok ? res.data?.testDestination.report : undefined;
  if (report && !report.ok) toast.error(firstLine(report.error) || unreachable);
}

export function CreateDestination({
  canCreate,
  servers,
  isInstanceAdmin,
  autoOpen = false,
  size = "default",
}: {
  canCreate: boolean;
  servers: DestinationServerOption[];
  isInstanceAdmin: boolean;
  autoOpen?: boolean;
  size?: "sm" | "default";
}) {
  const t = useTranslations("backups.create");
  const tb = useTranslations("backups");
  const tc = useTranslations("common");
  const tk = useTranslations("backups.recoveryKey");
  const router = useRouter();
  const [open, setOpen] = React.useState(autoOpen && canCreate);
  const { create } = usePendingCreate();

  // Without the tab the page falls back to Databases and unmounts this dialog.
  React.useEffect(() => {
    if (autoOpen)
      router.replace("/storage?tab=destinations", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [kind, setKind] = React.useState<DestinationKind>(
    useServerChoice() ? "server" : "s3",
  );
  const [name, setName] = React.useState("");
  const [serverId, setServerId] = React.useState(servers[0]?.id ?? "");
  const [path, setPath] = React.useState("");
  const [provider, setProvider] = React.useState<S3Provider>("cloudflare-r2");
  const [s3, setS3] = React.useState(EMPTY_S3);
  const [allowPrivate, setAllowPrivate] = React.useState(false);
  const [s3Args, setS3Args] = React.useState("");
  const brand = useBrand().name;
  const argsError = validateS3Args(s3Args, brand);
  const advancedSummary =
    kind === "server"
      ? path.trim() || t("summary.managedFolder")
      : [
          allowPrivate ? t("summary.ownNetwork") : null,
          s3Args.trim() ? t("summary.customFlags") : null,
        ]
          .filter(Boolean)
          .join(" · ") || t("summary.nothingSet");

  const hint = PROVIDERS.find((p) => p.id === provider)!.endpointHint;
  const setField =
    (k: keyof typeof s3) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setS3((f) => ({ ...f, [k]: e.target.value }));

  // Everything the SERVER asks for: checking only the bucket let a keyless form close, then fail.
  const valid =
    kind === "server"
      ? Boolean(serverId) && servers.length > 0
      : Boolean(s3.bucket.trim()) &&
        Boolean(s3.accessKey.trim()) &&
        Boolean(s3.secretKey.trim()) &&
        Boolean(endpointOrHint(s3.endpoint, hint)) &&
        !argsError;

  function reset() {
    setName("");
    setPath("");
    setS3(EMPTY_S3);
    setAllowPrivate(false);
    setS3Args("");
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    const typed = {
      kind,
      name,
      serverId,
      path,
      provider,
      allowPrivate,
      s3Args,
      ...s3,
    };
    const serverName = servers.find((s) => s.id === typed.serverId)?.name ?? "";
    setOpen(false);
    reset();
    create(
      {
        label:
          typed.name || (typed.kind === "server" ? serverName : typed.bucket),
        note: t("checking"),
      },
      async () => {
        const made = await gqlAction<{ createDestination: { id: string } }>(
          `mutation($input: CreateDestinationInput!) { createDestination(input: $input) { id } }`,
          {
            input:
              typed.kind === "server"
                ? {
                    name: typed.name || serverName,
                    kind: "server",
                    serverId: typed.serverId,
                    path: typed.path.trim() || null,
                  }
                : {
                    name: typed.name || typed.bucket,
                    kind: "s3",
                    provider: typed.provider.toUpperCase().replace(/-/g, "_"),
                    endpoint: endpointOrHint(typed.endpoint, hint),
                    region: typed.region,
                    bucket: typed.bucket,
                    accessKey: typed.accessKey,
                    secretKey: typed.secretKey,
                    allowPrivateEndpoint: typed.allowPrivate,
                    s3ExtraArgs: typed.s3Args.trim() || null,
                  },
          },
        );
        if (made.ok && made.data)
          await testNew(
            made.data.createDestination.id,
            tb("destination.unreachable"),
          );
        return made;
      },
      {
        success: t("added"),
        onSuccess: (data) => {
          if (data?.createDestination.id)
            offerRecoveryKey(
              data.createDestination.id,
              typed.name ||
                (typed.kind === "server" ? serverName : typed.bucket),
              tk,
            );
        },
        onError: () => {
          setKind(typed.kind);
          setName(typed.name);
          setServerId(typed.serverId);
          setPath(typed.path);
          setProvider(typed.provider);
          setAllowPrivate(typed.allowPrivate);
          setS3Args(typed.s3Args);
          setS3({
            endpoint: typed.endpoint,
            region: typed.region,
            bucket: typed.bucket,
            accessKey: typed.accessKey,
            secretKey: typed.secretKey,
          });
          setOpen(true);
        },
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          {canCreate ? (
            <DialogTrigger asChild>
              <Button size={size}>
                <Plus className="size-4" />
                {t("add")}
              </Button>
            </DialogTrigger>
          ) : (
            <span tabIndex={0}>
              <Button size={size} disabled>
                <Plus className="size-4" />
                {t("add")}
              </Button>
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent>
          {canCreate ? t("addTip") : tb("denied.addDestination")}
        </TooltipContent>
      </Tooltip>
      <DialogContent selfManaged className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <AnimatedHeight className="space-y-4">
            <DestinationKindPicker kind={kind} onChange={setKind} />

            <div className="space-y-2">
              <Label htmlFor="destination-name">{tb("fields.name")}</Label>
              <Input
                id="destination-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  kind === "server"
                    ? t("namePlaceholderServer")
                    : t("namePlaceholderS3")
                }
              />
            </div>

            {kind === "server" ? (
              <ServerFields
                servers={servers}
                serverId={serverId}
                onServerChange={setServerId}
              />
            ) : (
              <>
                <div className="space-y-2">
                  <FieldLabel
                    info={t("providerInfo")}
                    docs="backups.destinations"
                  >
                    {t("provider")}
                  </FieldLabel>
                  <Select
                    value={provider}
                    onValueChange={(v) => setProvider(v as S3Provider)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROVIDERS.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name ??
                            t(
                              p.id === "minio"
                                ? "providers.minio"
                                : "providers.other",
                            )}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <FieldLabel
                    info={t("endpointInfo")}
                    docs="backups.destinations"
                  >
                    {t("endpoint")}
                  </FieldLabel>
                  <Input
                    value={s3.endpoint}
                    onChange={setField("endpoint")}
                    placeholder={hint}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <FieldLabel
                      info={t.rich("regionInfo", {
                        code: (c) => <code className="font-mono">{c}</code>,
                      })}
                      docs="backups.destinations"
                    >
                      {t("region")}
                    </FieldLabel>
                    <Input
                      value={s3.region}
                      onChange={setField("region")}
                      placeholder="auto"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t("bucket")}</Label>
                    <Input
                      value={s3.bucket}
                      onChange={setField("bucket")}
                      placeholder="my-bucket"
                    />
                  </div>
                </div>
                <S3KeyFields
                  accessKey={s3.accessKey}
                  secretKey={s3.secretKey}
                  onAccessKey={setField("accessKey")}
                  onSecretKey={setField("secretKey")}
                />
              </>
            )}

            {(kind === "s3" || isInstanceAdmin) && (
              <Accordion type="single" collapsible>
                <AccordionItem value="advanced" className="border-none">
                  <AccordionTrigger className="group py-2 text-sm">
                    <span className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-2">
                      {tc("advanced")}
                      <span className="truncate text-xs font-normal text-muted-foreground group-data-[state=open]:hidden">
                        {advancedSummary}
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4 pt-2">
                    {kind === "server" ? (
                      <div className="space-y-2">
                        <FieldLabel
                          info={t("folderInfo")}
                          docs="backups.destinations"
                        >
                          {t("folder")}
                        </FieldLabel>
                        <Input
                          value={path}
                          onChange={(e) => setPath(e.target.value)}
                          placeholder="/mnt/backups"
                          className="font-mono text-xs"
                        />
                      </div>
                    ) : (
                      <>
                        {isInstanceAdmin && (
                          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border p-3 text-sm">
                            <Checkbox
                              checked={allowPrivate}
                              onCheckedChange={(v) =>
                                setAllowPrivate(v === true)
                              }
                              className="mt-0.5"
                            />
                            <span>
                              <span className="font-medium">
                                {t("ownNetwork")}
                              </span>
                              <span className="mt-1 block text-xs text-muted-foreground">
                                {t("ownNetworkHint")}
                              </span>
                            </span>
                          </label>
                        )}
                        <div className="space-y-2">
                          <FieldLabel
                            info={t("flagsInfo")}
                            docs="backups.destinations"
                          >
                            {t("flags")}
                            <BetaChip className="px-1.5 py-0" />
                          </FieldLabel>
                          <Input
                            value={s3Args}
                            onChange={(e) => setS3Args(e.target.value)}
                            placeholder="--s3-sign-accept-encoding=false"
                            className="font-mono text-xs"
                            autoComplete="off"
                            spellCheck={false}
                          />
                          {argsError ? (
                            <p className="text-xs text-destructive">
                              {argsError}
                            </p>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              {t.rich("flagsHint", {
                                count: Object.keys(S3_ARGS_ALLOWED).length,
                                code: (c) => (
                                  <code className="font-mono">{c}</code>
                                ),
                              })}
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            )}
          </AnimatedHeight>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function S3KeyFields({
  accessKey,
  secretKey,
  onAccessKey,
  onSecretKey,
  placeholder,
}: {
  accessKey: string;
  secretKey: string;
  onAccessKey: React.ChangeEventHandler<HTMLInputElement>;
  onSecretKey: React.ChangeEventHandler<HTMLInputElement>;
  placeholder?: string;
}) {
  const t = useTranslations("backups.create");
  const id = React.useId();
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${id}-access`}>{t("accessKey")}</Label>
        <Input
          id={`${id}-access`}
          value={accessKey}
          onChange={onAccessKey}
          placeholder={placeholder}
          className="font-mono text-xs"
          autoComplete="off"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-secret`}>{t("secretKey")}</Label>
        <Input
          id={`${id}-secret`}
          type="password"
          value={secretKey}
          onChange={onSecretKey}
          placeholder={placeholder}
          className="font-mono text-xs"
          autoComplete="off"
        />
      </div>
    </>
  );
}

function ServerFields({
  servers,
  serverId,
  onServerChange,
}: {
  servers: DestinationServerOption[];
  serverId: string;
  onServerChange: (v: string) => void;
}) {
  const t = useTranslations("backups.create");
  if (servers.length === 0) {
    return (
      <p className="rounded-xl border border-border bg-surface p-3 text-xs text-muted-foreground">
        {t("noServer")}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <FieldLabel info={t("serverInfo")} docs="backups.destinations">
        {t("server")}
      </FieldLabel>
      <Select value={serverId} onValueChange={onServerChange}>
        <SelectTrigger>
          <SelectValue placeholder={t("selectServer")} />
        </SelectTrigger>
        <SelectContent>
          {servers.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              <span className="flex items-center gap-2">
                <Server className="size-4 text-muted-foreground" />
                {s.name}
                <ServerRoleHint isDeploHost={s.isDeploHost} />
                {s.storageOnly && (
                  <Badge variant="muted" className="text-[10px] font-normal">
                    {t("storageOnly")}
                  </Badge>
                )}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
