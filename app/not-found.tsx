import { useTranslations } from "next-intl";

import { NotFoundGraphic } from "@/components/art/scenes";
import { Button } from "@/components/ui/button";
import Link from "@/components/ui/link";

export default function NotFound() {
  const t = useTranslations("common.notFound");
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 text-center">
      <p>
        <NotFoundGraphic className="h-auto w-80 max-w-full" />
        <span className="sr-only">404</span>
      </p>
      <p className="text-balance text-muted-foreground">{t("body")}</p>
      <Button asChild>
        <Link href="/">{t("backToOverview")}</Link>
      </Button>
    </div>
  );
}
