"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "@/lib/nav";
import { gql } from "@/lib/graphql-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import { OtpInput } from "@/components/ui/otp-input";
import { AlertCircle, Fingerprint, Loader2 } from "lucide-react";
import { useStepSwap } from "@/components/apps/wizard/wizard-card";
import { Collapse } from "@/components/ui/field-error";
import {
  getPasskeyAssertion,
  passkeyError,
  passkeysSupported,
} from "@/lib/passkey-client";
import { DocsLink } from "@/components/ui/docs-link";
import { cn } from "@/lib/utils";
import { safeNext } from "@/lib/team-path";

const LOGIN = /* GraphQL */ `
  mutation Login($email: String!, $password: String!) {
    login(email: $email, password: $password) {
      viewer {
        id
      }
      requiresTwoFactor
    }
  }
`;

const PASSKEY_CHALLENGE = /* GraphQL */ `
  mutation PasskeyChallenge {
    passkeyChallenge
  }
`;

const VERIFY_PASSKEY = /* GraphQL */ `
  mutation VerifyPasskeyLogin($response: JSON!) {
    verifyPasskeyLogin(response: $response) {
      viewer {
        id
      }
    }
  }
`;

const VERIFY_2FA = /* GraphQL */ `
  mutation VerifyTwoFactorLogin($code: String!, $recoveryCode: Boolean) {
    verifyTwoFactorLogin(code: $code, recoveryCode: $recoveryCode) {
      viewer {
        id
      }
    }
  }
`;

export default function LoginPage() {
  const t = useTranslations("auth.login");
  const tc = useTranslations("common");
  const tp = useTranslations("security.passkeyError");
  const next = useSearchParams().get("next");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { step, leaving, go } = useStepSwap<"password" | "code">("password");
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState("");

  function done() {
    const sp = new URLSearchParams(window.location.search);
    if (sp.has("client_id") && sp.has("sig")) {
      if (sp.get("prompt") === "login") sp.delete("prompt");
      window.location.assign(`/api/auth/oauth2/authorize?${sp}`);
      return;
    }
    window.location.assign(safeNext(next));
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setError(null);
    startTransition(async () => {
      try {
        const res = await gql<{ login: { requiresTwoFactor: boolean } }>(
          LOGIN,
          {
            email,
            password,
          },
        );
        if (res.login.requiresTwoFactor) {
          go("code", "forward");
          return;
        }
        done();
      } catch (err) {
        setError(err instanceof Error ? err.message : t("failed"));
      }
    });
  }

  function signInWithPasskey() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        if (!passkeysSupported()) throw new Error(t("passkeyUnsupported"));
        const { passkeyChallenge } = await gql<{ passkeyChallenge: unknown }>(
          PASSKEY_CHALLENGE,
        );
        const response = await getPasskeyAssertion(passkeyChallenge);
        await gql(VERIFY_PASSKEY, { response });
        done();
      } catch (err) {
        setError(passkeyError(tp, err));
      }
    });
  }

  function submitCode(raw: string) {
    const value = raw.trim();
    if (!value || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        await gql(VERIFY_2FA, { code: value, recoveryCode: useRecovery });
        done();
      } catch (err) {
        setError(err instanceof Error ? err.message : t("invalidCode"));
        setCode("");
      }
    });
  }

  function switchCodeKind() {
    setUseRecovery((v) => !v);
    setCode("");
    setError(null);
  }

  const banner = (
    <Collapse open={Boolean(error)}>
      <div className="mb-4 flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive-wash-strong px-3 py-2 text-sm text-destructive">
        <AlertCircle className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">{error}</span>
        <DocsLink
          topic="troubleshooting.signIn"
          label={t("whatToDo")}
          className="shrink-0 text-destructive"
        />
      </div>
    </Collapse>
  );

  const title = (heading: string, description: React.ReactNode) => (
    <div className="mb-5 text-center">
      <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
        {heading}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  );

  return (
    <div
      key={step}
      className={cn(leaving ? "animate-soft-out" : "deplo-stagger")}
    >
      {step === "code" ? (
        <>
          {title(
            t("twoFactor.title"),
            <>
              {useRecovery
                ? t("twoFactor.recoveryHint")
                : t("twoFactor.codeHint")}{" "}
              <DocsLink topic="team.twoFactor" />
            </>,
          )}
          {banner}
          <form
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              submitCode(code);
            }}
            className="space-y-4"
          >
            {useRecovery ? (
              <div className="space-y-2">
                <Label htmlFor="code">{t("twoFactor.recoveryLabel")}</Label>
                <Input
                  id="code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoComplete="one-time-code"
                  maxLength={24}
                  placeholder="xxxxx-xxxxx"
                  className="font-mono"
                  autoFocus
                  required
                />
              </div>
            ) : (
              <OtpInput
                value={code}
                onChange={setCode}
                onComplete={submitCode}
                disabled={pending}
                invalid={!!error}
                autoFocus
                label={t("twoFactor.codeLabel")}
              />
            )}
            <Button
              type="submit"
              className="w-full"
              disabled={pending || (!useRecovery && code.length !== 6)}
            >
              {pending && <Loader2 className="size-4 animate-spin" />}
              {t("twoFactor.verify")}
            </Button>
            <div className="flex items-center justify-between text-sm">
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground"
                onClick={switchCodeKind}
              >
                {useRecovery
                  ? t("twoFactor.useApp")
                  : t("twoFactor.useRecovery")}
              </button>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => {
                  go("password", "back");
                  setUseRecovery(false);
                  setCode("");
                  setError(null);
                }}
              >
                {tc("back")}
              </button>
            </div>
          </form>
        </>
      ) : (
        <>
          {title(t("title"), t("description"))}
          {banner}
          <form method="post" onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">{t("emailLabel")}</Label>
              <Input
                id="email"
                name="email"
                type="text"
                autoComplete="username"
                placeholder="you@example.com"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{tc("password.label")}</Label>
              <RevealInput
                id="password"
                name="password"
                autoComplete="current-password"
                placeholder="••••••••"
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" />}
              {t("signIn")}
            </Button>
          </form>
          <Button
            variant="outline"
            className="mt-3 w-full"
            onClick={signInWithPasskey}
            disabled={pending}
          >
            <Fingerprint className="size-4" />
            {t("passkey")}
          </Button>
        </>
      )}
    </div>
  );
}
