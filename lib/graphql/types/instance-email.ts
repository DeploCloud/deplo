import { builder } from "../builder";
import { InstanceSettingsRef } from "./instance";
import {
  getInstanceEmail,
  sendInstanceTestEmail,
  updateInstanceEmail,
  type InstanceEmail,
} from "@/lib/data/instance-settings/instance-email";

const InstanceEmailProviderEnum = builder.enumType("InstanceEmailProvider", {
  values: ["smtp", "resend"] as const,
});

const InstanceEmailRef = builder
  .objectRef<InstanceEmail>("InstanceEmail")
  .implement({
    description:
      "How the instance sends its own email. The sender's name and address, the signature and the logo come from the brand (InstanceBranding).",
    fields: (t) => ({
      provider: t.field({
        type: InstanceEmailProviderEnum,
        nullable: true,
        description: "Null: the instance sends no email of its own.",
        resolve: (e) => e.provider,
      }),
      smtpHost: t.exposeString("smtpHost", { nullable: true }),
      smtpPort: t.exposeInt("smtpPort", { nullable: true }),
      smtpUser: t.exposeString("smtpUser", { nullable: true }),
      secretSet: t.exposeBoolean("secretSet", {
        description:
          "Whether a password or API key is stored. It is write-only: nothing reads it back.",
      }),
    }),
  });

const InstanceEmailInput = builder.inputType("InstanceEmailInput", {
  fields: (t) => ({
    provider: t.field({
      type: InstanceEmailProviderEnum,
      required: false,
      description:
        "Null turns the instance's email off and forgets the secret.",
    }),
    smtpHost: t.string(),
    smtpPort: t.int({ description: "Defaults to 587." }),
    smtpUser: t.string(),
    secret: t.string({
      description:
        "The SMTP password or the Resend API key. Omit it to keep the stored one; a new provider or host needs it again.",
    }),
  }),
});

builder.objectField(InstanceSettingsRef, "email", (t) =>
  t.field({
    type: InstanceEmailRef,
    description: "How the instance sends its own email.",
    resolve: () => getInstanceEmail(),
  }),
);

builder.mutationFields((t) => ({
  updateInstanceEmail: t.field({
    type: InstanceEmailRef,
    authScopes: { instanceAdmin: true },
    description:
      "Choose how the instance sends its own email: an SMTP server or a Resend key, or null for none. The sender comes from the brand.",
    args: { input: t.arg({ type: InstanceEmailInput, required: true }) },
    resolve: (_r, { input }) =>
      updateInstanceEmail({
        provider: input.provider ?? null,
        smtpHost: input.smtpHost,
        smtpPort: input.smtpPort,
        smtpUser: input.smtpUser,
        secret: input.secret,
      }),
  }),
  sendInstanceTestEmail: t.string({
    authScopes: { instanceAdmin: true },
    description:
      "Send a test email from the instance to the caller's own address, which it returns.",
    resolve: () => sendInstanceTestEmail(),
  }),
}));
