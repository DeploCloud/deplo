"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TeamSubnetDTO } from "@/lib/data/ip-pool/subnets";
import { gqlAction } from "@/lib/graphql-client";

const WHOLE_TEAM = "team";

export function UseAddressDialog({
  subnet,
  nextFree,
}: {
  subnet: TeamSubnetDTO;
  nextFree: string;
}) {
  const t = useTranslations("teams.resources.network");
  const tc = useTranslations("common");
  const router = useRouter();
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState<string | null>(null);
  const [who, setWho] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const address = typed ?? nextFree;

  async function use(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    const res = await gqlAction(
      `mutation TakeAddress($serverId: ID!, $address: String!, $appId: ID) {
        takeAddress(serverId: $serverId, address: $address, appId: $appId)
      }`,
      {
        serverId: subnet.serverId,
        address: address.trim(),
        appId: who === WHOLE_TEAM ? null : who,
      },
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("used", { address: address.trim() }));
    setOpen(false);
    setTyped(null);
    setWho("");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="ms-auto">
          {t("useAddress")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={(e) => void use(e)} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("useTitle", { cidr: subnet.cidr })}</DialogTitle>
            <DialogDescription className="text-balance">
              {t("useDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-address`}>{t("address")}</Label>
            <Input
              id={`${id}-address`}
              className="font-mono"
              value={address}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-who`}>{t("forWhom")}</Label>
            <Select value={who} onValueChange={setWho}>
              <SelectTrigger id={`${id}-who`}>
                <SelectValue placeholder={t("forWhom")} />
              </SelectTrigger>
              <SelectContent>
                {subnet.apps.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
                <SelectItem value={WHOLE_TEAM}>{t("wholeTeam")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending || !who || !address.trim()}>
              {t("useAddress")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
