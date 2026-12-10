import { builder } from "../builder";
import { InstanceSettingsRef } from "./instance";
import {
  brandingForSettings,
  getInstanceBranding,
  updateInstanceBranding,
  type InstanceBranding,
} from "@/lib/data/branding/store";

const InstanceBrandingRef = builder
  .objectRef<InstanceBranding>("InstanceBranding")
  .implement({
    description:
      "The name, images and links this instance shows instead of Deplo's own (white-label). One brand per instance.",
    fields: (t) => ({
      name: t.exposeString("name", {
        description:
          "The name every page, email and message uses: the custom name, or Deplo.",
      }),
      customName: t.exposeString("customName", {
        nullable: true,
        description:
          "The name set here, null while the instance is called Deplo.",
      }),
      logoLight: t.exposeString("logoLight", {
        nullable: true,
        description:
          "Where the logo for light backgrounds loads from, or null.",
      }),
      logoDark: t.exposeString("logoDark", {
        nullable: true,
        description: "Where the logo for dark backgrounds loads from, or null.",
      }),
      icon: t.exposeString("icon", {
        nullable: true,
        description:
          "Where the square icon loads from (browser tab, home screen), or null.",
      }),
      senderName: t.exposeString("senderName", { nullable: true }),
      senderAddress: t.exposeString("senderAddress", {
        nullable: true,
        description: "The address instance email is sent from.",
      }),
      emailSignature: t.exposeString("emailSignature", {
        nullable: true,
        description:
          "One text under every instance email, the same in every language.",
      }),
      supportUrl: t.exposeString("supportUrl", { nullable: true }),
      privacyUrl: t.exposeString("privacyUrl", { nullable: true }),
      termsUrl: t.exposeString("termsUrl", { nullable: true }),
      poweredBy: t.exposeBoolean("poweredBy", {
        description:
          'Show "Powered by Deplo" under the login, the sidebar and instance email. On by default; turning it off is free.',
      }),
      docsLinks: t.exposeBoolean("docsLinks", {
        description:
          'Show the "Learn more" links to Deplo\'s manual. Off hides every one; they never point anywhere else.',
      }),
      whiteLabeled: t.exposeBoolean("whiteLabeled", {
        description:
          'True when the instance has a name of its own or "Powered by" is off.',
      }),
    }),
  });

const InstanceBrandingInput = builder.inputType("InstanceBrandingInput", {
  description:
    "Only the fields given change; null or an empty string clears one. An image is a base64 data URI.",
  fields: (t) => ({
    name: t.string(),
    logoLight: t.string(),
    logoDark: t.string(),
    icon: t.string(),
    senderName: t.string(),
    senderAddress: t.string(),
    emailSignature: t.string(),
    supportUrl: t.string(),
    privacyUrl: t.string(),
    termsUrl: t.string(),
    poweredBy: t.boolean(),
    docsLinks: t.boolean(),
  }),
});

builder.queryFields((t) => ({
  instanceBranding: t.field({
    type: InstanceBrandingRef,
    authScopes: { instanceAdmin: true },
    description:
      "This instance's brand, as set under Settings, Platform, Branding.",
    resolve: () => getInstanceBranding(),
  }),
}));

builder.mutationFields((t) => ({
  updateInstanceBranding: t.field({
    type: InstanceBrandingRef,
    authScopes: { instanceAdmin: true },
    description:
      "Change the instance's brand. Takes effect at once for every page, email and message, and is recorded in Activity.",
    args: { input: t.arg({ type: InstanceBrandingInput, required: true }) },
    resolve: (_r, { input }) => updateInstanceBranding(input),
  }),
}));

// Read with the other instance settings (get_instance); the branding permission writes it.
builder.objectField(InstanceSettingsRef, "branding", (t) =>
  t.field({
    type: InstanceBrandingRef,
    description:
      "The brand this instance shows: name, images, links and switches.",
    resolve: () => brandingForSettings(),
  }),
);
