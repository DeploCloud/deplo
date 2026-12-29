import { useTranslations } from "next-intl";

import { NoServicesGraphic } from "@/components/art/scenes";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { ScreenMessage } from "@/components/shared/screen-message";

// DEP-279: whoever is left with only closing teams, instead of the onboarding that creates one.
export function NoActiveServicesScreen() {
  const t = useTranslations("teams.noServices");
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <ScreenMessage
        graphic={<NoServicesGraphic className="h-auto w-70" />}
        title={t("title")}
        description={t("description")}
      >
        <SignOutButton className="w-auto" />
      </ScreenMessage>
    </div>
  );
}
