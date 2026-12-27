"use client";

import * as React from "react";
import { ArrowLeft, Pencil, Rocket } from "lucide-react";
import { motion, useAnimate } from "motion/react";
import { useTranslations } from "next-intl";

import { EASE_OUT } from "@/components/motion/presets";
import { softIn, Stagger } from "@/components/motion/stagger";
import { AvatarPicker } from "@/components/shared/avatar-picker";
import {
  avatarChoiceFromValue,
  avatarPreviewUrl,
  avatarSeedFromName,
  randomFaceValue,
} from "@/lib/apps/avatar-shared";
import {
  avatarInitials,
  TeamAvatar,
  TeamPlaceholder,
  UserAvatar,
} from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Field, fieldControl, invalidField } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordField, RevealInput } from "@/components/ui/password-field";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import {
  normalizeUsername,
  USERNAME_MAX,
  USERNAME_MIN,
  validateUsername,
} from "@/lib/username";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

const NAME_MAX = 16;

export type AccountDraft = {
  image: string | null;
  name: string;
  handle: string;
  handleEdited: boolean;
  email: string;
  password: string;
  confirm: string;
};

export type TeamDraft = { name: string; image: string | null };

const EMPTY_ACCOUNT: AccountDraft = {
  image: null,
  name: "",
  handle: "",
  handleEdited: false,
  email: "",
  password: "",
  confirm: "",
};

export const EMPTY_TEAM: TeamDraft = { name: "", image: null };

export function newAccountDraft(): AccountDraft {
  return { ...EMPTY_ACCOUNT, image: randomFaceValue() };
}

function useSettledSeed(name: string, ms = 600): string {
  const seed = name.trim() ? avatarSeedFromName(name) : "";
  const [settled, setSettled] = React.useState(seed);
  React.useEffect(() => {
    const t = setTimeout(() => setSettled(seed), ms);
    return () => clearTimeout(t);
  }, [seed, ms]);
  return settled;
}

export function draftHandle(d: AccountDraft): string {
  return d.handleEdited ? d.handle : normalizeUsername(d.name);
}

export function accountReady(d: AccountDraft): boolean {
  return (
    d.name.trim() !== "" &&
    d.email.includes("@") &&
    passwordMeetsPolicy(d.password) &&
    d.confirm === d.password &&
    !validateUsername(draftHandle(d))
  );
}

function GreetingTail({ name }: { name: string }) {
  const [box, animate] = useAnimate<HTMLSpanElement>();
  const measured = React.useRef<HTMLSpanElement>(null);
  const first = name.trim().split(/\s+/)[0] ?? "";
  const shown =
    first.length > NAME_MAX ? `${first.slice(0, NAME_MAX)}...` : first;
  const text = shown ? `, ${shown}` : ".";

  React.useLayoutEffect(() => {
    if (measured.current)
      animate(
        box.current,
        { width: measured.current.scrollWidth },
        { duration: 0.3, ease: "easeOut" },
      );
  }, [text, animate, box]);

  return (
    <span
      ref={box}
      className="inline-block overflow-hidden align-bottom whitespace-pre"
    >
      <span ref={measured} className="inline-block whitespace-pre">
        {text}
      </span>
    </span>
  );
}

function SubmitFace({
  pending,
  icon: Icon,
  children,
}: {
  pending: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <span className="grid place-items-center">
      <span
        className={cn(
          "col-start-1 row-start-1 flex items-center gap-2",
          pending && "invisible",
        )}
      >
        {Icon && <Icon className="size-4" />}
        {children}
      </span>
      {pending && <Spinner className="col-start-1 row-start-1 size-4" />}
    </span>
  );
}

function StepTitle({
  title,
  description,
}: {
  title: React.ReactNode;
  description: React.ReactNode;
}) {
  return (
    <div className="text-center">
      <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
        {title}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

export function AccountStep({
  draft,
  onChange,
  description,
  note,
  submitLabel,
  pending = false,
  emailLocked = false,
  onSubmit,
  children,
}: {
  draft: AccountDraft;
  onChange: (next: AccountDraft) => void;
  description: React.ReactNode;
  note: React.ReactNode;
  submitLabel: string;
  pending?: boolean;
  emailLocked?: boolean;
  onSubmit: () => void;
  children?: React.ReactNode;
}) {
  const t = useTranslations("auth.wizard");
  const tc = useTranslations("common");
  const handle = draftHandle(draft);
  const pictureChoice = avatarChoiceFromValue(draft.image);
  // A name with no Latin letter makes no username: say so instead of a Continue that never lights up.
  const bad = handle || draft.name.trim() ? validateUsername(handle) : null;
  const handleError = draft.handleEdited ? bad : null;
  const nameError = draft.handleEdited ? null : bad;
  const mismatch =
    draft.confirm !== "" && draft.confirm !== draft.password
      ? t("mismatch")
      : null;
  const set = <K extends keyof AccountDraft>(k: K, v: AccountDraft[K]) =>
    onChange({ ...draft, [k]: v });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (accountReady(draft) && !pending) onSubmit();
      }}
    >
      <Stagger>
        <div className="flex justify-center">
          <AvatarPicker
            quiet
            label={t("addPicture")}
            hasImage={Boolean(draft.image)}
            sources={{
              choice: pictureChoice,
              letters: avatarInitials(draft.name, handle),
            }}
            onSave={async (next) => {
              set("image", next);
              return { ok: true };
            }}
            preview={
              <UserAvatar
                name={draft.name}
                username={handle}
                avatarUrl={avatarPreviewUrl(draft.image)}
                size="4xl"
              />
            }
          />
        </div>
        <StepTitle
          title={
            <>
              {t.rich("welcome", {
                nowrap: (c) => (
                  <span className="whitespace-nowrap">
                    {c}
                    <GreetingTail name={draft.name} />
                  </span>
                ),
              })}
            </>
          }
          description={description}
        />
        {children}
        <div className="space-y-2">
          <Label htmlFor="name">{t("nameLabel")}</Label>
          <Field error={nameError}>
            <Input
              id="name"
              value={draft.name}
              onChange={(e) => set("name", e.target.value)}
              autoComplete="name"
              placeholder="Ada Lovelace"
              required
              maxLength={80}
              autoFocus
              aria-invalid={Boolean(nameError)}
              className={cn(fieldControl, nameError && invalidField)}
            />
          </Field>
          {draft.handleEdited ? (
            <Field error={handleError}>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-sm text-muted-foreground">
                  @
                </span>
                <Input
                  id="username"
                  value={draft.handle}
                  onChange={(e) => set("handle", e.target.value)}
                  autoComplete="username"
                  minLength={USERNAME_MIN}
                  maxLength={USERNAME_MAX}
                  aria-label={t("handleLabel")}
                  autoFocus
                  aria-invalid={Boolean(handleError)}
                  className={cn(
                    "ps-7",
                    fieldControl,
                    handleError && invalidField,
                  )}
                />
              </div>
            </Field>
          ) : (
            <button
              type="button"
              onClick={() => onChange({ ...draft, handle, handleEdited: true })}
              className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              @{handle || t("handlePlaceholder")}
              <Pencil className="size-3" />
            </button>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">{tc("email")}</Label>
          <Input
            id="email"
            type="email"
            value={draft.email}
            onChange={(e) => set("email", e.target.value)}
            autoComplete="email"
            placeholder="you@example.com"
            required
            disabled={emailLocked}
          />
        </div>
        <PasswordField
          id="password"
          value={draft.password}
          onChange={(password) => set("password", password)}
          required
        />
        <div className="space-y-2">
          <Label htmlFor="confirm">{tc("password.confirmLabel")}</Label>
          <Field error={mismatch}>
            <RevealInput
              id="confirm"
              value={draft.confirm}
              onChange={(e) => set("confirm", e.target.value)}
              autoComplete="new-password"
              placeholder={tc("password.confirmPlaceholder")}
              required
              aria-invalid={Boolean(mismatch)}
              className={cn(fieldControl, mismatch && invalidField)}
            />
          </Field>
        </div>
        {note}
        <Button
          type="submit"
          className="w-full"
          disabled={pending || !accountReady(draft)}
        >
          <SubmitFace pending={pending}>{submitLabel}</SubmitFace>
        </Button>
      </Stagger>
    </form>
  );
}

export function TeamStep({
  draft,
  onChange,
  title,
  description,
  submitLabel,
  onBack,
  pending = false,
  note,
  onSubmit,
}: {
  draft: TeamDraft;
  onChange: (next: TeamDraft) => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  submitLabel: string;
  onBack?: () => void;
  pending?: boolean;
  note?: React.ReactNode;
  onSubmit: () => void;
}) {
  const t = useTranslations("auth.wizard");
  const tc = useTranslations("common");
  const ready = draft.name.trim() !== "";
  const seed = useSettledSeed(draft.name);
  const picture = avatarPreviewUrl(draft.image);
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !pending) onSubmit();
      }}
    >
      <Stagger>
        <div className="flex justify-center">
          <AvatarPicker
            quiet
            label={t("addTeamPicture")}
            hasImage={Boolean(draft.image)}
            sources={{
              team: true,
              choice: avatarChoiceFromValue(draft.image),
              letters: seed,
            }}
            onSave={async (image) => {
              onChange({ ...draft, image });
              return { ok: true };
            }}
            preview={
              picture || seed ? (
                <TeamAvatar name={seed} avatarUrl={picture} size="4xl" />
              ) : (
                <TeamPlaceholder className="size-20" />
              )
            }
          />
        </div>
        <StepTitle
          title={title ?? t("teamTitle")}
          description={description ?? t("teamDescription")}
        />
        <div className="space-y-2">
          <Label htmlFor="teamName">{t("teamNameLabel")}</Label>
          <Input
            id="teamName"
            value={draft.name}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
            placeholder="Acme"
            required
            maxLength={80}
            autoFocus
          />
        </div>
        {note}
        <div className="flex items-center gap-2">
          {onBack && (
            <Button
              type="button"
              variant="ghost"
              onClick={onBack}
              disabled={pending}
            >
              <ArrowLeft className="size-4" />
              {tc("back")}
            </Button>
          )}
          <Button type="submit" className="flex-1" disabled={pending || !ready}>
            <SubmitFace pending={pending} icon={Rocket}>
              {submitLabel}
            </SubmitFace>
          </Button>
        </div>
      </Stagger>
    </form>
  );
}

export function StepDots({
  steps,
  current,
}: {
  steps: { id: string; label: string }[];
  current: string;
}) {
  return (
    <motion.ol {...softIn()} className="mt-8 flex justify-center gap-1.5">
      {steps.map((s) => (
        <motion.li
          key={s.id}
          aria-current={s.id === current ? "step" : undefined}
          className={cn(
            "h-1 rounded-full transition-colors duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
            s.id === current ? "bg-foreground" : "bg-border",
          )}
          initial={false}
          animate={{ width: s.id === current ? 32 : 16 }}
          transition={{ duration: 0.5, ease: EASE_OUT }}
        >
          <span className="sr-only">{s.label}</span>
        </motion.li>
      ))}
    </motion.ol>
  );
}
