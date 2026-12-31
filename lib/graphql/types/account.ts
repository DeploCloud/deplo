import { builder } from "../builder";
import {
  updateProfile,
  updateEmail,
  changePassword,
  updateMyAvatar,
  setMyLocale,
} from "@/lib/data/account";
import { markV1NewsSeen } from "@/lib/data/updates/v1-news";
import { LocaleEnum } from "./enums";

builder.mutationFields((t) => ({
  updateProfile: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description:
      "Update the current user's display name, and their handle when one is given. The handle is the instance-wide public username: lowercase letters, numbers, - and _, 3-32 characters, unique. Returns true.",
    args: {
      name: t.arg.string({ required: true }),
      username: t.arg.string({ required: false }),
    },
    resolve: async (_r, { name, username }) => {
      await updateProfile({ name, username: username ?? undefined });
      return true;
    },
  }),
  setMyLocale: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description:
      "Choose the language the panel speaks to the current user, or pass null for automatic. Only a published language is accepted. Returns true.",
    args: { locale: t.arg({ type: LocaleEnum, required: false }) },
    resolve: async (_r, { locale }) => {
      await setMyLocale(locale ?? null);
      return true;
    },
  }),
  markV1NewsSeen: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description:
      "Remember that the current user has seen the news of version 1.0, so the panel does not show it again. Returns true.",
    resolve: async () => {
      await markV1NewsSeen();
      return true;
    },
  }),
  updateMyAvatar: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description:
      "Set the current user's picture SOURCE: a base64 image data-URI (png/jpeg/webp, downscaled to 256x256 by the browser as a convenience - the size and grammar are enforced here), `<style>:<preset>:<seed>` for a generated picture (`pixelbot` faces, `initials` monograms), or `initials` for the monogram. Null or empty clears the choice, which falls back to the monogram. Returns true.",
    args: { image: t.arg.string({ required: false }) },
    resolve: async (_r, { image }) => {
      await updateMyAvatar(image ?? null);
      return true;
    },
  }),
  updateEmail: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description:
      "Change the current user's email after re-checking their password. Returns true.",
    args: {
      email: t.arg.string({ required: true }),
      currentPassword: t.arg.string({ required: true }),
    },
    resolve: async (_r, { email, currentPassword }) => {
      await updateEmail({ email, currentPassword });
      return true;
    },
  }),
  changePassword: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description:
      "Change the current user's password after verifying the current one. Returns true.",
    args: {
      currentPassword: t.arg.string({ required: true }),
      newPassword: t.arg.string({ required: true }),
    },
    resolve: async (_r, { currentPassword, newPassword }) => {
      await changePassword({ currentPassword, newPassword });
      return true;
    },
  }),
}));
