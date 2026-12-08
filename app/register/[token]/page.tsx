import Link from "@/components/ui/link";
import { getTranslations } from "next-intl/server";
import { getRegistrationLinkInfo } from "@/lib/data/members/registration-redeem";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { InvalidLinkGraphic } from "@/components/auth/invalid-link-graphic";
import { Button } from "@/components/ui/button";
import { RegisterWizard } from "./register-wizard";

export async function generateMetadata() {
  const t = await getTranslations("auth.register");
  return { title: t("metaTitle") };
}

export default async function RegisterPage(
  props: PageProps<"/register/[token]">,
) {
  const { token } = await props.params;
  const info = await getRegistrationLinkInfo(token);
  const sp = await props.searchParams;
  const t = await getTranslations("auth.register");

  return (
    <div className="relative grid min-h-dvh place-items-center px-4 pt-10 pb-16">
      <div className="deplo-grid-bg pointer-events-none absolute inset-0" />
      <div className="z-10 flex w-full justify-center">
        {info.valid ? (
          <RegisterWizard
            token={token}
            mode={info.mode}
            teams={info.teams}
            prefill={{ name: one(sp.name, 80), email: one(sp.email, 254) }}
          />
        ) : (
          <>
            <AuthChrome />
            <div className="deplo-stagger w-full max-w-sm text-center">
              <InvalidLinkGraphic className="mx-auto mb-4" />
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                {t("invalidTitle")}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("invalidBody")}
              </p>
              <Button asChild variant="outline" className="mt-6 w-full">
                <Link href="/login">{t("goToSignIn")}</Link>
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function one(v: string | string[] | undefined, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
