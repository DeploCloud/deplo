import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { CertificatesPanel } from "@/components/settings/certificates/certificates-panel";
import { listCertificates } from "@/lib/data/certificates/store";
import { listAllTeamsForAdmin } from "@/lib/data/teams";
import { isInstanceAdmin } from "@/lib/membership";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", {
      section: t("label.certificates"),
    }),
  };
}

export default async function SettingsCertificatesPage() {
  if (!(await isInstanceAdmin())) notFound();
  const [certificates, teams] = await Promise.all([
    listCertificates(),
    listAllTeamsForAdmin(),
  ]);
  return (
    <CertificatesPanel
      certificates={certificates}
      teams={teams.map((t) => ({
        id: t.id,
        name: t.name,
        avatarUrl: t.avatarUrl,
      }))}
    />
  );
}
