import Link from "@/components/ui/link";
import { getTranslations } from "next-intl/server";
import { activationLinkInfo } from "@/lib/data/account-links/activation";
import { AuthFrame } from "@/components/auth/auth-frame";
import { InvalidLink } from "@/components/auth/invalid-link";
import { ActivateForm } from "./activate-form";

export async function generateMetadata() {
  const t = await getTranslations("auth.activate");
  return { title: t("metaTitle") };
}

export default async function ActivatePage(
  props: PageProps<"/activate/[token]">,
) {
  const { token } = await props.params;
  const person = await activationLinkInfo(token);
  const t = await getTranslations("auth.activate");
  const tr = await getTranslations("auth.register");

  return (
    <AuthFrame>
      <div className="z-10 flex w-full justify-center">
        {person ? (
          <ActivateForm token={token} email={person.email} />
        ) : (
          <InvalidLink
            title={t("invalidTitle")}
            body={t("invalidBody")}
            action={<Link href="/login">{tr("goToSignIn")}</Link>}
          />
        )}
      </div>
    </AuthFrame>
  );
}
