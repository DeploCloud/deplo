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
import { Fingerprint } from "lucide-react";
import { useStepSwap } from "@/components/apps/wizard/wizard-card";
import { ErrorBanner } from "@/components/auth/error-banner";
import { Stagger } from "@/components/motion/stagger";
import { SoftSwap } from "@/components/motion/step-swap";
import {
  getPasskeyAssertion,
  passkeyError,
  passkeysSupported,
} from "@/lib/passkey-client";
import { DocsLink } from "@/components/ui/docs-link";
import { safeNext } from "@/lib/team-path";
import { Spinner } from "@/components/ui/spinner";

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

// What a login link that did not open a session sends here: a step still owed, or why it was refused.
const LINK_STEPS = { code: "code", passkey: "passkey" } as const;
const LINK_ERRORS = {
  expired: "link.expired",
  suspended: "link.suspended",
  busy: "link.busy",
} as const;

const pick = <T extends object>(map: T, key: string | null) =>
  key && Object.hasOwn(map, key) ? map[key as keyof T] : null;

export default function LoginPage() {
  const t = useTranslations("auth.login");
  const tc = useTranslations("common");
  const tp = useTranslations("security.passkeyError");
  const params = useSearchParams();
  const next = params.get("next");
  const link = params.get("link");
  const [error, setError] = useState<string | null>(() => {
    const refused = pick(LINK_ERRORS, link);
    return refused && t(refused);
  });
  const [pending, startTransition] = useTransition();
  const { step, leaving, go } = useStepSwap<"password" | "code" | "passkey">(
    pick(LINK_STEPS, link) ?? "password",
  );
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState("");

  function done() {
    const sp = new URLSearchParams(window.location.search);
    if (sp.has("client_id") && sp.has("sig")) {
      if (sp.get("prompt") === "login") sp.delete("prompt");
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- an API route, not a page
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

  function backToPassword() {
    go("password", "back");
    setUseRecovery(false);
    setCode("");
    setError(null);
  }

  const banner = (
    <ErrorBanner
      error={error}
      className="mb-4"
      action={
        <DocsLink
          topic="troubleshooting.signIn"
          label={t("whatToDo")}
          className="shrink-0 text-destructive"
        />
      }
    />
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
    <SoftSwap key={step} leaving={leaving}>
      {step === "code" ? (
        <Stagger>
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
              {pending && <Spinner className="size-4" />}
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
                onClick={backToPassword}
              >
                {tc("back")}
              </button>
            </div>
          </form>
        </Stagger>
      ) : step === "passkey" ? (
        <Stagger>
          {title(t("passkeyStep.title"), t("passkeyStep.hint"))}
          {banner}
          <Button
            className="w-full"
            onClick={signInWithPasskey}
            disabled={pending}
          >
            {pending ? (
              <Spinner className="size-4" />
            ) : (
              <Fingerprint className="size-4" />
            )}
            {t("passkey")}
          </Button>
          <div className="mt-4 flex justify-end text-sm">
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={backToPassword}
            >
              {tc("back")}
            </button>
          </div>
        </Stagger>
      ) : (
        <Stagger>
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
              {pending && <Spinner className="size-4" />}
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
        </Stagger>
      )}
    </SoftSwap>
  );
}
