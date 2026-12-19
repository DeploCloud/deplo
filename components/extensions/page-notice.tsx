"use client";

import { WorkerNotice } from "@/components/settings/extensions/extension-list";
import { gqlAction } from "@/lib/graphql-client";
import type { WorkerHealth } from "@/lib/extensions/breaker";
import { useRouter } from "@/lib/nav";

/** Above an extension page: its worker's last error, and Resume for the instance admin. */
export function ExtensionPageNotice({
  installationId,
  name,
  worker,
  canResume,
}: {
  installationId: string;
  name: string;
  worker: WorkerHealth;
  canResume: boolean;
}) {
  const router = useRouter();
  return (
    <WorkerNotice
      name={name}
      worker={worker}
      onResume={
        canResume
          ? async () => {
              const res = await gqlAction(
                `mutation ResumeExtension($id: ID!) { resumeExtension(id: $id) { id } }`,
                { id: installationId },
              );
              if (res.ok) router.refresh();
              return res;
            }
          : undefined
      }
    />
  );
}
