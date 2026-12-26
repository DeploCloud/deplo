import { useTranslations } from "next-intl";

import { UnpluggedGraphic } from "@/components/art/scenes";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { AuthFrame } from "@/components/auth/auth-frame";
import { ScreenMessage } from "@/components/shared/screen-message";
import { Button } from "@/components/ui/button";
import Link from "@/components/ui/link";

export function ConsentRefusal({
  clientName,
  title,
  detail,
}: {
  clientName?: string;
  title: string;
  detail: string;
}) {
  const t = useTranslations("oauth.refusal");
  return (
    <AuthFrame>
      <AuthChrome />
      <div className="relative z-10 w-full">
        <ScreenMessage
          graphic={<UnpluggedGraphic className="h-auto w-100 max-w-full" />}
          title={title}
          description={
            <>
              {clientName
                ? t("noAccess", { name: clientName })
                : t("nothingConnected")}{" "}
              {detail}
            </>
          }
        >
          <Button asChild variant="outline">
            <Link href="/">{t("back")}</Link>
          </Button>
        </ScreenMessage>
      </div>
    </AuthFrame>
  );
}
