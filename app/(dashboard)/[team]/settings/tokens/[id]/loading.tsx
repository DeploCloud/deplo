import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Bone } from "@/components/ui/skeleton";
import { TokenEditorSkeleton } from "@/components/settings/tokens/token-editor-skeleton";

export default function Loading() {
  const t = useTranslations("tokens");
  return (
    <div className="space-y-6" aria-busy>
      <div className="space-y-3">
        <Link
          href="/settings/tokens"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t("page.allTokens")}
        </Link>
        <PageHeader
          docs="tokens.overview"
          title={<Bone>{t("editor.namePlaceholder")}</Bone>}
          description={
            <Bone>
              <code className="font-mono">{`deplo_ab12cd${"•".repeat(8)}`}</code>
              {" · "}
              {t("page.used", { created: "2 months ago", used: "2 days ago" })}
            </Bone>
          }
        />
      </div>
      <TokenEditorSkeleton mode="edit" />
    </div>
  );
}
