import Link from "@/components/ui/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { checkSetupKey, isSetupNeeded } from "@/lib/auth/setup";
import { noteBrowserReached } from "@/lib/data/takeover";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { InvalidLinkGraphic } from "@/components/auth/invalid-link-graphic";
import { OnboardingWizard } from "@/components/auth/onboarding-wizard";
import { Button } from "@/components/ui/button";
import { docsUrl } from "@/lib/docs";
import { AuthFrame } from "@/components/auth/auth-frame";
import { Stagger } from "@/components/motion/stagger";

export async function generateMetadata() {
  const t = await getTranslations("auth.setup");
  return { title: t("metaTitle") };
}

export default async function SetupPage(props: PageProps<"/setup">) {
  if (!(await isSetupNeeded())) redirect("/login");
  await noteBrowserReached();

  const raw = (await props.searchParams).key;
  const key = typeof raw === "string" ? raw : null;
  const state = checkSetupKey(key);
  const t = await getTranslations("auth.setup");
  const locale = await getLocale();

  return (
    <AuthFrame>
      <div className="z-10 flex w-full justify-center">
        {state === "ok" ? (
          <OnboardingWizard setupKey={key} />
        ) : (
          <>
            <AuthChrome />
            <div className="w-full max-w-sm text-center">
              <Stagger>
                <InvalidLinkGraphic className="mx-auto mb-4" />
                <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                  {state === "missing" ? t("missingTitle") : t("invalidTitle")}
                </h1>
                <p className="mt-1 text-sm text-balance text-muted-foreground">
                  {state === "missing" ? t("missingBody") : t("invalidBody")}
                </p>
                <Button asChild variant="outline" className="mt-6 w-full">
                  <Link
                    href={docsUrl("install.overview", locale)}
                    target="_blank"
                  >
                    {t("readDocs")}
                  </Link>
                </Button>
              </Stagger>
            </div>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
