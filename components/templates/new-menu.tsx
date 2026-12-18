"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  ArrowUpRight,
  ChevronDown,
  FileCode2,
  Link2,
  Plus,
} from "lucide-react";

import Link from "@/components/ui/link";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GitHubIcon } from "@/components/shared/brand-icons";
import { useRouter } from "@/lib/nav";
import { newAppHref, type OverviewPlacement } from "@/lib/overview-links";

const SUBMIT_URL = "https://github.com/DeploCloud/templates";

/** What the Templates page creates besides a template: a compose app, or a template for everyone. */
export function TemplatesNewMenu({
  canDeploy,
  placement,
}: {
  canDeploy: boolean;
  placement: OverviewPlacement | null;
}) {
  const t = useTranslations("templates.newMenu");
  const [linkOpen, setLinkOpen] = React.useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" className="rounded-full">
            <Plus />
            {t("new")}
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {canDeploy && (
            <>
              <DropdownMenuItem asChild>
                <Link href={newAppHref(placement, { source: "compose" })}>
                  <FileCode2 />
                  {t("compose")}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setLinkOpen(true)}>
                <Link2 />
                {t("composeLink")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem asChild>
            <a href={SUBMIT_URL} target="_blank" rel="noreferrer noopener">
              <GitHubIcon className="size-4" />
              {t("submit")}
              <ArrowUpRight className="ms-auto text-muted-foreground" />
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ComposeLinkDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        placement={placement}
      />
    </>
  );
}

/** Any compose file by its link: /new loads it the way it loads a template. */
function ComposeLinkDialog({
  open,
  onOpenChange,
  placement,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placement: OverviewPlacement | null;
}) {
  const t = useTranslations("templates.composeLink");
  const tc = useTranslations("common");
  const router = useRouter();
  const [url, setUrl] = React.useState("");
  const [bad, setBad] = React.useState(false);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const link = url.trim();
    if (!/^https:\/\/\S+$/i.test(link)) return setBad(true);
    router.push(newAppHref(placement, { compose: link }));
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setUrl("");
          setBad(false);
        }
      }}
    >
      <DialogContent>
        <form noValidate className="grid gap-4" onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="compose-link">{t("label")}</Label>
            <Input
              id="compose-link"
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setBad(false);
              }}
              placeholder="https://acme.com/docker-compose.yml"
              aria-invalid={bad}
              autoFocus
            />
            {bad && (
              <p role="alert" className="text-xs text-destructive">
                {t("invalid")}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!url.trim()}>
              {tc("continue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
