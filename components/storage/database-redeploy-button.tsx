"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";
import { gqlAction } from "@/lib/graphql-client";
import { Spinner } from "@/components/ui/spinner";

export function DatabaseRedeployButton({
  id,
  variant = "default",
  size = "sm",
}: {
  id: string;
  variant?: "outline" | "default" | "secondary";
  size?: "sm" | "default";
}) {
  const t = useTranslations("databases.redeploy");
  const ta = useTranslations("databases.actions");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const canControl = useAppCan("control_databases");

  function redeploy() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!) { redeployDatabase(id: $id) { id } }`,
        { id },
      );
      if (res.ok) {
        toast.success(t("done"));
        router.refresh();
      } else toast.error(res.error);
    });
  }

  if (!canControl)
    return (
      <CapabilityTip cap="control_databases">
        <Button data-primary-action="" variant={variant} size={size} disabled>
          <RotateCcw className="size-4" />
          {ta("redeploy")}
        </Button>
      </CapabilityTip>
    );

  return (
    <SimpleTooltip content={t("tip")}>
      <Button
        data-primary-action=""
        variant={variant}
        size={size}
        onClick={redeploy}
        disabled={pending}
      >
        <Spinner icon={RotateCcw} spinning={pending} className="size-4" />
        {pending ? t("redeploying") : ta("redeploy")}
      </Button>
    </SimpleTooltip>
  );
}
