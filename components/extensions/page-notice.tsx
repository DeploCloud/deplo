"use client";

import {
  resumeExtension,
  WorkerNotice,
} from "@/components/settings/extensions/worker-notice";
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
              const res = await resumeExtension(installationId);
              if (res.ok) router.refresh();
              return res;
            }
          : undefined
      }
    />
  );
}
