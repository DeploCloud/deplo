"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { Trash2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { revokeDescription } from "@/components/settings/tokens/revoke-copy";
import { RerollTokenDialog } from "@/components/settings/tokens/reroll-token-dialog";
import { gqlAction } from "@/lib/graphql-client";
import type { ApiTokenDTO } from "@/lib/data/tokens/listing";
import { useFormats } from "@/lib/i18n/format";

/** A new secret for the token, or its end. */
export function TokenActions({
  token,
  activeTeamId,
  onRerolled,
}: {
  token?: ApiTokenDTO;
  activeTeamId: string;
  onRerolled: (raw: string) => void;
}) {
  const t = useTranslations("tokens.editor");
  const tr = useTranslations("tokens.revoke");
  const f = useFormats();
  const router = useRouter();
  const [revokeOpen, setRevokeOpen] = React.useState(false);
  const [rerollOpen, setRerollOpen] = React.useState(false);
  return (
    <>
      {token && !token.oauthClientName && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => setRerollOpen(true)}
        >
          <RefreshCw className="size-4" />
          {t("reroll")}
        </Button>
      )}

      <Button
        type="button"
        variant="outline"
        className="w-full text-destructive hover:text-destructive"
        onClick={() => setRevokeOpen(true)}
      >
        <Trash2 className="size-4" />
        {tr("action")}
      </Button>

      {token && !token.oauthClientName && (
        <RerollTokenDialog
          tokenId={token.id}
          tokenName={token.name}
          open={rerollOpen}
          onOpenChange={setRerollOpen}
          onRerolled={onRerolled}
        />
      )}

      {token && (
        <ConfirmAction
          open={revokeOpen}
          onOpenChange={setRevokeOpen}
          title={tr("title")}
          description={tr.rich("body", {
            name: token.name,
            strong: (c) => <strong>{c}</strong>,
          })}
          consequence={revokeDescription(tr, f, {
            teams: token.teamsReached,
            activeTeamId,
            scoped: token.scoped,
          })}
          confirmLabel={tr("action")}
          successMessage={tr("done")}
          onConfirm={async () => {
            const res = await gqlAction(
              `mutation($id: ID!) { revokeToken(id: $id) }`,
              { id: token.id },
            );
            if (res.ok) {
              router.push("/settings/tokens");
              router.refresh();
            }
            return res;
          }}
        />
      )}
    </>
  );
}
