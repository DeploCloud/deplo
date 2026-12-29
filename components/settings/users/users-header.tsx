"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { UserPlus } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";

export function UsersHeader({
  count,
  onRegister,
  children,
}: {
  count: number | null;
  onRegister?: () => void;
  children?: React.ReactNode;
}) {
  const t = useTranslations("members.users");
  return (
    <PageHeader
      docs="instance.users"
      title={
        <span className="flex items-center gap-2">
          {t("title")}
          <Bone box loading={count === null}>
            <Badge variant="secondary" className="tabular-nums">
              {count ?? 0}
            </Badge>
          </Bone>
        </span>
      }
      description={t("description")}
      actions={
        <>
          <Button size="sm" disabled={!onRegister} onClick={onRegister}>
            <UserPlus className="size-4" />
            {t("register")}
          </Button>
          {children}
        </>
      }
    />
  );
}
