import type { useTranslations } from "next-intl";
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser";

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && browserSupportsWebAuthn();
}

export async function createPasskeyCredential(
  optionsJSON: unknown,
): Promise<unknown> {
  return startRegistration({
    optionsJSON: optionsJSON as Parameters<
      typeof startRegistration
    >[0]["optionsJSON"],
  });
}

export async function getPasskeyAssertion(
  optionsJSON: unknown,
): Promise<unknown> {
  return startAuthentication({
    optionsJSON: optionsJSON as Parameters<
      typeof startAuthentication
    >[0]["optionsJSON"],
  });
}

export function passkeyError(
  t: ReturnType<typeof useTranslations<"security.passkeyError">>,
  e: unknown,
  panelUrl?: string | null,
): string {
  const wrongPlace = panelUrl
    ? t("wrongPlaceUrl", { url: panelUrl })
    : t("wrongPlace");

  if (e instanceof WebAuthnError) {
    switch (e.code) {
      case "ERROR_CEREMONY_ABORTED":
        return t("cancelled");
      case "ERROR_INVALID_DOMAIN":
      case "ERROR_INVALID_RP_ID":
        return wrongPlace;
      case "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED":
        return t("alreadyRegistered");
      case "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT":
      case "ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT":
        return t("unusableDevice");
      case "ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG":
      case "ERROR_AUTHENTICATOR_GENERAL_ERROR":
        return t("refused");
    }
  }
  if (e instanceof Error) {
    if (e.name === "NotAllowedError") return t("cancelled");
    if (e.name === "InvalidStateError") return t("alreadyRegistered");
    if (e.name === "SecurityError") return wrongPlace;
    if (e.name === "NotSupportedError") return t("unsupported");
    if (e.message) return e.message;
  }
  return t("failed");
}
