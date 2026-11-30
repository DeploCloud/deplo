import { notFound } from "next/navigation";

import { CertificatesPanel } from "@/components/settings/certificates-panel";
import { listCertificates } from "@/lib/data/certificates/store";
import { listAllTeamsForAdmin } from "@/lib/data/teams";
import { isInstanceAdmin } from "@/lib/membership";

export const metadata = { title: "Settings · Certificates" };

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
