import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";
import { NewTokenMenu } from "@/components/settings/tokens/new-token-menu";
import { TokensListSkeleton } from "@/components/settings/tokens/tokens-list";

export default function Loading() {
  const t = useTranslations("tokens.page");
  const nav = useTranslations("shell.nav.label");
  return (
    <div className="space-y-6" aria-busy>
      <PageHeader
        docs="tokens.overview"
        title={nav("apiTokens")}
        description={t("description")}
        actions={<NewTokenMenu />}
      />
      <TokensListSkeleton />
    </div>
  );
}
