"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TeamOption } from "@/components/servers/server-team-access";
import { gqlAction } from "@/lib/graphql-client";

export function GiveDialog({
  serverId,
  address,
  teams,
  onClose,
  onDone,
}: {
  serverId: string;
  address: string | null;
  teams: TeamOption[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const t = useTranslations("servers.network");
  const tc = useTranslations("common");
  const [teamId, setTeamId] = React.useState("");
  const [pending, setPending] = React.useState(false);

  async function give() {
    setPending(true);
    const res = await gqlAction(
      `mutation AssignAddress($id: ID!, $address: String!, $teamId: ID!) {
        assignAddress(serverId: $id, address: $address, teamId: $teamId)
      }`,
      { id: serverId, address, teamId },
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("given", { address: address ?? "" }));
    setTeamId("");
    onClose();
    await onDone();
  }

  return (
    <Dialog open={address !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("giveTitle", { address: address ?? "" })}
          </DialogTitle>
          <DialogDescription className="text-balance">
            {t("giveDescription")}
          </DialogDescription>
        </DialogHeader>
        <Select value={teamId} onValueChange={setTeamId}>
          <SelectTrigger aria-label={t("teamLabel")}>
            <SelectValue placeholder={t("teamLabel")} />
          </SelectTrigger>
          <SelectContent>
            {teams.map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button onClick={() => void give()} disabled={pending || !teamId}>
            {t("give")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
