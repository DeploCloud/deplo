import { CloudOff } from "lucide-react";
import { useTranslations } from "next-intl";

import { SignOutButton } from "@/components/auth/sign-out-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

// DEP-279: whoever is left with only closing teams, instead of the onboarding that creates one.
export function NoActiveServicesScreen() {
  const t = useTranslations("teams.noServices");
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-full bg-muted">
            <CloudOff className="size-5 text-muted-foreground" />
          </div>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription className="mt-1 text-balance">
            {t("description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SignOutButton />
        </CardContent>
      </Card>
    </div>
  );
}
