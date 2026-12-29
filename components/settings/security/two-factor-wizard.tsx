"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { useTranslations } from "next-intl";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  KeyRound,
  Lock,
  ScanLine,
  ShieldCheck,
  Smartphone,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, fieldControl, invalidField } from "@/components/ui/field-error";
import { RevealInput } from "@/components/ui/password-field";
import { Checkbox } from "@/components/ui/checkbox";
import { OtpInput } from "@/components/ui/otp-input";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { WizardStepper } from "@/components/shared/wizard-stepper";
import { AuthenticatorAppGraphic } from "./authenticator-app-graphic";
import { SetupKey } from "./setup-key";
import { deploMarkDataUri } from "@/components/logo";
import { copyText } from "@/lib/clipboard";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

const START_ENROLMENT = /* GraphQL */ `
  mutation StartTwoFactorEnrolment($password: String!) {
    startTwoFactorEnrolment(password: $password) {
      totpUri
      recoveryCodes
    }
  }
`;

const CONFIRM_ENROLMENT = /* GraphQL */ `
  mutation ConfirmTwoFactorEnrolment($code: String!) {
    confirmTwoFactorEnrolment(code: $code)
  }
`;

type StepId = "password" | "scan" | "verify" | "codes";

const STEP_IDS: StepId[] = ["password", "scan", "verify", "codes"];

// Each step's title and blurb live in security.wizard.steps.<id>.
const ICON: Record<StepId, React.ComponentType<{ className?: string }>> = {
  password: Lock,
  scan: ScanLine,
  verify: Smartphone,
  codes: KeyRound,
};

const APPS = ["1Password", "Bitwarden", "Google Authenticator", "Aegis"];

function secretOf(uri: string): string {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

export function TwoFactorWizard({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("security.wizard");
  const tc = useTranslations("common");
  const ts = useTranslations("shared");
  const router = useRouter();
  const [step, setStep] = React.useState<StepId>("password");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [password, setPassword] = React.useState("");
  const [totpUri, setTotpUri] = React.useState("");
  const [backupCodes, setBackupCodes] = React.useState<string[]>([]);
  const [code, setCode] = React.useState("");
  const [saved, setSaved] = React.useState(false);

  const STEPS = STEP_IDS.map((id) => ({ id, label: t(`steps.${id}.label`) }));
  const index = STEPS.findIndex((s) => s.id === step);
  const StepIcon = ICON[step];
  const title = t(`steps.${step}.title`);
  const blurb = t(`steps.${step}.blurb`);

  function reset() {
    setStep("password");
    setPassword("");
    setTotpUri("");
    setBackupCodes([]);
    setCode("");
    setSaved(false);
    setError(null);
    setPending(false);
  }

  function close() {
    onOpenChange(false);
    setTimeout(reset, 200);
  }

  async function enable() {
    setPending(true);
    setError(null);
    const res = await gqlAction<
      { startTwoFactorEnrolment: { totpUri: string; recoveryCodes: string[] } },
      { totpUri: string; recoveryCodes: string[] }
    >(START_ENROLMENT, { password }, (d) => d.startTwoFactorEnrolment);
    setPending(false);
    if (!res.ok || !res.data) {
      setError(res.ok ? t("enrolmentFailed") : res.error);
      return;
    }
    setTotpUri(res.data.totpUri);
    setBackupCodes(res.data.recoveryCodes);
    setStep("scan");
  }

  async function verify(submitted = code) {
    if (submitted.length !== 6 || pending) return;
    setPending(true);
    setError(null);
    const res = await gqlAction(CONFIRM_ENROLMENT, { code: submitted });
    setPending(false);
    if (!res.ok) {
      setError(res.error);
      setCode("");
      return;
    }
    setStep("codes");
  }

  function finish() {
    toast.success(t("enabled"));
    close();
    router.refresh();
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (step === "password" && password) void enable();
    else if (step === "scan") setStep("verify");
    else if (step === "verify") void verify();
    else if (step === "codes" && saved) finish();
  }

  async function copyCodes() {
    if (!(await copyText(backupCodes.join("\n")))) return;
    toast.success(t("codesCopied"));
  }

  function downloadCodes() {
    const blob = new Blob(
      [
        `${t("fileTitle")}\n\n`,
        `${t("fileHint")}\n\n`,
        backupCodes.join("\n"),
        "\n",
      ],
      { type: "text/plain" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "deplo-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const locked = step === "codes";

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) onOpenChange(true);
        // The answer being waited for turns two-factor on, and only this dialog shows the recovery codes.
        else if (!pending) close();
      }}
    >
      <DialogContent
        selfManaged
        className="sm:max-w-lg"
        hideClose={locked}
        onInteractOutside={(e) => locked && e.preventDefault()}
        onEscapeKeyDown={(e) => locked && e.preventDefault()}
      >
        <DialogHeader className="space-y-0 pr-8">
          <DialogTitle className="sr-only">{t("title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("description")}
          </DialogDescription>
          <WizardStepper
            steps={STEPS}
            current={step}
            reachable={(s) => s === step}
            onSelect={setStep}
          />
        </DialogHeader>

        <form onSubmit={onSubmit} className="grid gap-4">
          <AnimatedHeight className="mx-auto flex w-full max-w-md flex-col gap-5 py-2">
            <div className="flex flex-col items-center gap-2 text-center">
              <span
                className={cn(
                  "flex size-10 items-center justify-center rounded-full",
                  step === "codes"
                    ? "bg-[var(--warning)]/10"
                    : "bg-primary-wash-strong",
                )}
              >
                <StepIcon
                  className={cn(
                    "size-5",
                    step === "codes" ? "text-[var(--warning)]" : "text-primary",
                  )}
                />
              </span>
              <h2 className="text-base font-semibold lg:text-lg">{title}</h2>
              <p className="text-sm text-balance text-muted-foreground">
                {blurb}
              </p>
            </div>

            {error && step !== "password" && (
              <p
                role="alert"
                className="rounded-xl border border-destructive/40 bg-destructive-wash-strong px-3 py-2 text-center text-sm text-destructive"
              >
                {error}
              </p>
            )}

            {step === "password" && (
              <div className="space-y-4">
                <Field error={error}>
                  <RevealInput
                    autoComplete="current-password"
                    placeholder={t("passwordPlaceholder")}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError(null);
                    }}
                    autoFocus
                    aria-invalid={Boolean(error)}
                    className={cn(fieldControl, error && invalidField)}
                  />
                </Field>
                <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3">
                  <AuthenticatorAppGraphic className="size-12 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium">{t("needApp")}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {APPS.map((a) => (
                        <span
                          key={a}
                          className="rounded-xl bg-background px-2 py-0.5 text-xs text-muted-foreground ring-1 ring-border ring-inset"
                        >
                          {a}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {step === "scan" && (
              <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
                <div className="mx-auto w-fit rounded-2xl border border-border bg-white p-3 shadow-sm ring-1 ring-black/5">
                  <QRCodeSVG
                    value={totpUri}
                    size={180}
                    bgColor="#ffffff"
                    fgColor="#0a0a0a"
                    level="H"
                    marginSize={0}
                    imageSettings={{
                      src: deploMarkDataUri(),
                      height: 44,
                      width: 44,
                      excavate: true,
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">{t("byHand")}</p>
                  <SetupKey secret={secretOf(totpUri)} />
                </div>
              </div>
            )}

            {step === "verify" && (
              <div className="space-y-3">
                <OtpInput
                  value={code}
                  onChange={setCode}
                  onComplete={(v) => void verify(v)}
                  disabled={pending}
                  invalid={!!error}
                  autoFocus
                  label={t("codeLabel")}
                />
                <p className="text-center text-xs text-muted-foreground">
                  {t("codeHint")}
                </p>
              </div>
            )}

            {step === "codes" && (
              <div className="space-y-4">
                <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-border bg-surface p-3">
                  {backupCodes.map((c, i) => (
                    <li
                      key={c}
                      className="flex items-baseline gap-2 font-mono text-xs"
                    >
                      <span className="w-4 shrink-0 text-right text-muted-foreground/60 tabular-nums">
                        {i + 1}
                      </span>
                      <span className="select-all">{c}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={copyCodes}
                  >
                    <Copy className="size-4" />
                    {tc("copy")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={downloadCodes}
                  >
                    <Download className="size-4" />
                    {ts("download")}
                  </Button>
                </div>
                <label className="flex items-start gap-2 rounded-xl border border-border p-3 text-sm">
                  <Checkbox
                    checked={saved}
                    onCheckedChange={(v) => setSaved(v === true)}
                    className="mt-0.5"
                  />
                  {t("savedCheck")}
                </label>
              </div>
            )}
          </AnimatedHeight>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setStep(STEPS[index - 1].id)}
              disabled={step !== "verify" || pending}
              className={cn(step !== "verify" && "invisible")}
            >
              <ChevronLeft className="size-4" />
              {tc("back")}
            </Button>
            <div className="flex gap-2">
              {step !== "codes" && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={close}
                  disabled={pending}
                >
                  {tc("cancel")}
                </Button>
              )}
              {step === "password" && (
                <Button type="submit" disabled={pending || !password}>
                  {pending && <Spinner className="size-4" />}
                  {tc("continue")}
                </Button>
              )}
              {step === "scan" && (
                <Button type="submit">
                  {t("scanned")}
                  <ChevronRight className="size-4" />
                </Button>
              )}
              {step === "verify" && (
                <Button type="submit" disabled={pending || code.length !== 6}>
                  {pending ? (
                    <Spinner className="size-4" />
                  ) : (
                    <ShieldCheck className="size-4" />
                  )}
                  {t("turnOn")}
                </Button>
              )}
              {step === "codes" && (
                <Button type="submit" disabled={!saved}>
                  <Check className="size-4" />
                  {tc("done")}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
