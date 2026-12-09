"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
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
import { AnimatedHeight } from "@/components/shared/animated-height";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SchedulePicker } from "@/components/shared/schedule-picker";
import { TimezonePicker } from "@/components/servers/timezone-picker";
import { dstSkipWarning } from "@/lib/crons/cron-tz";
import { gqlAction } from "@/lib/graphql-client";
import type { CronJobDTO } from "@/lib/data/crons/dto";
import { Spinner } from "@/components/ui/spinner";

const SERVICE_INHERIT = "__default__";

const CREATE = /* GraphQL */ `
  mutation ($targetKind: WorkloadKind!, $targetId: ID!, $input: CronJobInput!) {
    createCronJob(targetKind: $targetKind, targetId: $targetId, input: $input) {
      id
    }
  }
`;

const UPDATE = /* GraphQL */ `
  mutation ($id: ID!, $input: CronJobInput!) {
    updateCronJob(id: $id, input: $input) {
      id
    }
  }
`;

interface EnvRow {
  key: string;
  value: string;
}

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function CronJobDialog({
  open,
  onOpenChange,
  targetKind,
  targetId,
  services,
  primaryService,
  job,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  targetKind: "app" | "database";
  targetId: string;
  services: string[];
  primaryService?: string | null;
  job?: CronJobDTO;
}) {
  const t = useTranslations("crons.dialog");
  const tCommon = useTranslations("common");
  const tSchedule = useTranslations("shared.schedule");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [pickerNow] = React.useState(() => Date.now());

  const [name, setName] = React.useState(job?.name ?? "");
  const [description, setDescription] = React.useState(job?.description ?? "");
  const [service, setService] = React.useState(job?.service ?? SERVICE_INHERIT);
  const [schedule, setSchedule] = React.useState(job?.schedule ?? "0 3 * * *");
  const [timezone, setTimezone] = React.useState(
    () => job?.timezone ?? browserZone(),
  );
  const [shell, setShell] = React.useState<string>(job?.shell ?? "sh");
  const [command, setCommand] = React.useState(job?.command ?? "");
  const [enabled, setEnabled] = React.useState(job?.enabled ?? true);
  const [timeoutMinutes, setTimeoutMinutes] = React.useState(
    String(Math.round((job?.timeoutSeconds ?? 3600) / 60)),
  );
  const [maxAttempts, setMaxAttempts] = React.useState(
    String(job?.maxAttempts ?? 1),
  );
  const [overlap, setOverlap] = React.useState<string>(job?.overlap ?? "skip");
  const [keepRuns, setKeepRuns] = React.useState(String(job?.keepRuns ?? 50));
  const [workdir, setWorkdir] = React.useState(job?.workdir ?? "");
  const [user, setUser] = React.useState(job?.user ?? "");
  const [env, setEnv] = React.useState<EnvRow[]>(() =>
    (job?.envKeys ?? []).map((key) => ({ key, value: "" })),
  );
  const [envTouched, setEnvTouched] = React.useState(false);
  const storedKeys = React.useMemo(() => new Set(job?.envKeys ?? []), [job]);

  const timeout = Number(timeoutMinutes) || 0;
  const attempts = Number(maxAttempts) || 1;
  const worstCaseHours = (timeout * attempts) / 60;
  const overBudget = worstCaseHours > 24;
  const dstGap = dstSkipWarning(schedule, timezone);
  const canSave = name.trim() !== "" && command.trim() !== "" && !overBudget;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    const input = {
      name: name.trim(),
      description: description.trim(),
      service: service === SERVICE_INHERIT ? "" : service,
      schedule,
      timezone,
      shell,
      command: command.trim(),
      enabled,
      timeoutSeconds: Math.round(timeout * 60),
      maxAttempts: attempts,
      overlap,
      keepRuns: Number(keepRuns) || 50,
      workdir: workdir.trim(),
      user: user.trim(),
      ...(envTouched
        ? {
            env: env
              .filter((r) => r.key.trim() !== "")
              .map((r) => ({
                key: r.key.trim(),
                value:
                  r.value === "" && storedKeys.has(r.key.trim())
                    ? null
                    : r.value,
              })),
          }
        : {}),
    };
    startTransition(async () => {
      const res = job
        ? await gqlAction(UPDATE, { id: job.id, input })
        : await gqlAction(CREATE, { targetKind, targetId, input });
      if (res.ok) {
        toast.success(job ? t("saved") : t("created"));
        onOpenChange(false);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{job ? t("editTitle") : t("newTitle")}</DialogTitle>
          <DialogDescription className="mt-1">
            {t("description")}
          </DialogDescription>
        </DialogHeader>

        <form className="grid gap-4" onSubmit={submit}>
          <AnimatedHeight className="grid gap-4" scroll={false}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel
                  htmlFor="cron-name"
                  info={t("nameInfo")}
                  docs="cron.create"
                >
                  {t("name")}
                </FieldLabel>
                <Input
                  id="cron-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("namePlaceholder")}
                  autoFocus
                />
              </div>
              {services.length > 1 && (
                <div className="space-y-2">
                  <FieldLabel
                    htmlFor="cron-service"
                    info={t("containerInfo")}
                    docs="cron.create"
                  >
                    {t("container")}
                  </FieldLabel>
                  <Select value={service} onValueChange={setService}>
                    <SelectTrigger id="cron-service">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SERVICE_INHERIT}>
                        {primaryService
                          ? t("appsOwnNamed", { service: primaryService })
                          : t("appsOwn")}
                      </SelectItem>
                      {services.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <SchedulePicker
              docs="cron.create"
              id="cron-schedule"
              value={schedule}
              onChange={setSchedule}
              timezone={timezone}
              trailing={
                <div className="space-y-2">
                  <FieldLabel
                    htmlFor="cron-timezone"
                    info={t("timezoneInfo")}
                    docs="cron.create"
                  >
                    {t("timezone")}
                  </FieldLabel>
                  <TimezonePicker
                    id="cron-timezone"
                    value={timezone}
                    onChange={setTimezone}
                    now={pickerNow}
                  />
                </div>
              }
            />
            {dstGap && (
              <p className="text-xs text-warning">
                {tSchedule("dstSkip", dstGap)}
              </p>
            )}

            <div className="space-y-2">
              <FieldLabel
                htmlFor="cron-command"
                info={t("commandInfo")}
                docs="cron.create"
              >
                {t("command")}
              </FieldLabel>
              <Textarea
                id="cron-command"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="php artisan schedule:run"
                rows={3}
                className="font-mono text-sm"
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-3">
              <FieldLabel
                htmlFor="cron-enabled"
                info={t("enabledInfo")}
                docs="cron.create"
              >
                {t("enabled")}
              </FieldLabel>
              <Switch
                id="cron-enabled"
                checked={enabled}
                onCheckedChange={setEnabled}
              />
            </div>

            <Accordion type="single" collapsible>
              <AccordionItem value="advanced" className="border-none">
                <AccordionTrigger className="py-2 text-sm">
                  {tCommon("advanced")}
                </AccordionTrigger>
                <AccordionContent className="space-y-4 pt-2">
                  <div className="space-y-2">
                    <FieldLabel
                      htmlFor="cron-description"
                      info={t("descriptionInfo")}
                      docs="cron.create"
                    >
                      {t("descriptionLabel")}
                    </FieldLabel>
                    <Input
                      id="cron-description"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={t("descriptionPlaceholder")}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <FieldLabel
                        htmlFor="cron-shell"
                        info={t("shellInfo")}
                        docs="cron.create"
                      >
                        {t("shell")}
                      </FieldLabel>
                      <Select value={shell} onValueChange={setShell}>
                        <SelectTrigger id="cron-shell">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="sh">sh</SelectItem>
                          <SelectItem value="bash">bash</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <FieldLabel
                        htmlFor="cron-overlap"
                        info={t("overlapInfo")}
                        docs="cron.create"
                      >
                        {t("overlap")}
                      </FieldLabel>
                      <Select value={overlap} onValueChange={setOverlap}>
                        <SelectTrigger id="cron-overlap">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="skip">{t("skip")}</SelectItem>
                          <SelectItem value="allow">{t("allow")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <FieldLabel
                        htmlFor="cron-timeout"
                        info={t("timeoutInfo")}
                        docs="cron.create"
                      >
                        {t("timeout")}
                      </FieldLabel>
                      <Input
                        id="cron-timeout"
                        type="number"
                        min={1}
                        max={1440}
                        value={timeoutMinutes}
                        onChange={(e) => setTimeoutMinutes(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <FieldLabel
                        htmlFor="cron-attempts"
                        info={t("attemptsInfo")}
                        docs="cron.history"
                      >
                        {t("attempts")}
                      </FieldLabel>
                      <Input
                        id="cron-attempts"
                        type="number"
                        min={1}
                        max={4}
                        value={maxAttempts}
                        onChange={(e) => setMaxAttempts(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <FieldLabel
                        htmlFor="cron-keep"
                        info={t("keepRunsInfo")}
                        docs="cron.history"
                      >
                        {t("keepRuns")}
                      </FieldLabel>
                      <Input
                        id="cron-keep"
                        type="number"
                        min={10}
                        max={500}
                        value={keepRuns}
                        onChange={(e) => setKeepRuns(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <FieldLabel
                        htmlFor="cron-workdir"
                        info={t("workdirInfo")}
                        docs="cron.create"
                      >
                        {t("workdir")}
                      </FieldLabel>
                      <Input
                        id="cron-workdir"
                        value={workdir}
                        onChange={(e) => setWorkdir(e.target.value)}
                        placeholder="/app"
                        className="font-mono text-sm"
                      />
                    </div>
                    <div className="space-y-2">
                      <FieldLabel
                        htmlFor="cron-user"
                        info={t("userInfo")}
                        docs="cron.create"
                      >
                        {t("user")}
                      </FieldLabel>
                      <Input
                        id="cron-user"
                        value={user}
                        onChange={(e) => setUser(e.target.value)}
                        placeholder="root"
                        className="font-mono text-sm"
                      />
                    </div>
                  </div>

                  {attempts > 1 && (
                    <p
                      className={
                        overBudget
                          ? "text-xs text-destructive"
                          : "text-xs text-muted-foreground"
                      }
                    >
                      {t("budget", {
                        attempts,
                        timeout,
                        hours: Number(worstCaseHours.toFixed(1)),
                      })}
                      {overBudget ? ` ${t("overBudget")}` : ""}
                    </p>
                  )}

                  <div className="space-y-2">
                    <FieldLabel info={t("variablesInfo")} docs="env.overview">
                      {t("variables")}
                    </FieldLabel>
                    {env.map((row, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input
                          value={row.key}
                          onChange={(e) => {
                            setEnvTouched(true);
                            setEnv((rows) =>
                              rows.map((r, j) =>
                                j === i ? { ...r, key: e.target.value } : r,
                              ),
                            );
                          }}
                          placeholder="API_KEY"
                          className="font-mono text-sm"
                        />
                        <Input
                          value={row.value}
                          onChange={(e) => {
                            setEnvTouched(true);
                            setEnv((rows) =>
                              rows.map((r, j) =>
                                j === i ? { ...r, value: e.target.value } : r,
                              ),
                            );
                          }}
                          placeholder={
                            storedKeys.has(row.key)
                              ? t("unchanged")
                              : t("value")
                          }
                          type="password"
                          className="font-mono text-sm"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={
                            row.key
                              ? t("removeNamed", { name: row.key })
                              : t("removeVariable")
                          }
                          onClick={() => {
                            setEnvTouched(true);
                            setEnv((rows) => rows.filter((_, j) => j !== i));
                          }}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setEnvTouched(true);
                        setEnv((rows) => [...rows, { key: "", value: "" }]);
                      }}
                    >
                      <Plus className="size-4" />
                      {t("addVariable")}
                    </Button>
                    {job && envTouched && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("blankKeeps")}
                      </p>
                    )}
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </AnimatedHeight>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={pending || !canSave}>
              {pending && <Spinner className="size-4" />}
              {job ? tCommon("save") : t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
