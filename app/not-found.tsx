import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import { BrandMark } from "@/components/brand/brand-logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  const t = useTranslations("common.notFound");
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 text-center">
      <BrandMark size={40} className="opacity-80" />
      <div className="space-y-1">
        <p className="text-5xl font-semibold tracking-tight">404</p>
        <p className="text-muted-foreground">{t("body")}</p>
      </div>
      <Button asChild>
        <Link href="/">{t("backToOverview")}</Link>
      </Button>
    </div>
  );
}
