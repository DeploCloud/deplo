import Link from "@/components/ui/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { checkSetupKey, isSetupNeeded } from "@/lib/auth/setup";
import { noteBrowserReached } from "@/lib/data/takeover";
import { InvalidLink } from "@/components/auth/invalid-link";
import { OnboardingWizard } from "@/components/auth/onboarding-wizard";
import { docsUrl } from "@/lib/docs";
import { currentBrand } from "@/lib/branding/current";
import { AuthFrame } from "@/components/auth/auth-frame";

export async function generateMetadata() {
  const t = await getTranslations("auth.setup");
  // The title names the brand already, so it skips the "- <brand>" suffix.
  return { title: { absolute: t("metaTitle") } };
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
          <InvalidLink
            title={state === "missing" ? t("missingTitle") : t("invalidTitle")}
            body={state === "missing" ? t("missingBody") : t("invalidBody")}
            action={
              currentBrand().docsLinks && (
                <Link
                  href={docsUrl("install.overview", locale)}
                  target="_blank"
                >
                  {t("readDocs")}
                </Link>
              )
            }
          />
        )}
      </div>
    </AuthFrame>
  );
}
