import Link from "@/components/ui/link";
import { getTranslations } from "next-intl/server";
import { getRegistrationLinkInfo } from "@/lib/data/members/registration-redeem";
import { InvalidLink } from "@/components/auth/invalid-link";
import { RegisterWizard } from "./register-wizard";
import { AuthFrame } from "@/components/auth/auth-frame";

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
    <AuthFrame>
      <div className="z-10 flex w-full justify-center">
        {info.valid ? (
          <RegisterWizard
            token={token}
            mode={info.mode}
            teams={info.teams}
            prefill={{ name: one(sp.name, 80), email: one(sp.email, 254) }}
          />
        ) : (
          <InvalidLink
            title={t("invalidTitle")}
            body={t("invalidBody")}
            action={<Link href="/login">{t("goToSignIn")}</Link>}
          />
        )}
      </div>
    </AuthFrame>
  );
}

function one(v: string | string[] | undefined, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
