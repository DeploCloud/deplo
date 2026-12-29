"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { AuthChrome } from "@/components/auth/auth-chrome";
import { ErrorBanner } from "@/components/auth/error-banner";
import { BrandLogo } from "@/components/brand/brand-logo";
import { SoftIn, Stagger } from "@/components/motion/stagger";
import { Button } from "@/components/ui/button";
import { Field, fieldControl, invalidField } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordField, RevealInput } from "@/components/ui/password-field";
import { Spinner } from "@/components/ui/spinner";
import { gql } from "@/lib/graphql-client";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import { cn } from "@/lib/utils";

const ACTIVATE = /* GraphQL */ `
  mutation ActivateAccount($token: String!, $password: String!) {
    activateAccount(token: $token, password: $password) {
      viewer {
        id
      }
    }
  }
`;

export function ActivateForm({
  token,
  email,
}: {
  token: string;
  email: string;
}) {
  const t = useTranslations("auth.activate");
  const tw = useTranslations("auth.wizard");
  const tc = useTranslations("common");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const mismatch =
    confirm !== "" && confirm !== password ? tw("mismatch") : null;
  const ready = passwordMeetsPolicy(password) && confirm === password;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        await gql(ACTIVATE, { token, password });
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so every layout reads the new session
        window.location.assign("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : t("failed"));
      }
    });
  }

  return (
    <>
      <AuthChrome />
      <div className="w-full max-w-sm">
        <SoftIn className="mb-8 flex justify-center">
          <BrandLogo className="text-3xl" />
        </SoftIn>
        <form method="post" onSubmit={submit} className="space-y-5">
          <Stagger>
            <div className="text-center">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                {t("title")}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("description")}
              </p>
            </div>
            <ErrorBanner error={error} />
            <div className="space-y-2">
              <Label htmlFor="email">{tc("email")}</Label>
              <Input
                id="email"
                type="email"
                value={email}
                autoComplete="username"
                readOnly
              />
            </div>
            <PasswordField
              id="password"
              value={password}
              onChange={setPassword}
              required
            />
            <div className="space-y-2">
              <Label htmlFor="confirm">{tc("password.confirmLabel")}</Label>
              <Field error={mismatch}>
                <RevealInput
                  id="confirm"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  placeholder={tc("password.confirmPlaceholder")}
                  required
                  aria-invalid={Boolean(mismatch)}
                  className={cn(fieldControl, mismatch && invalidField)}
                />
              </Field>
            </div>
            <Button
              type="submit"
              className="w-full"
              disabled={pending || !ready}
            >
              {pending && <Spinner className="size-4" />}
              {t("submit")}
            </Button>
          </Stagger>
        </form>
      </div>
    </>
  );
}
