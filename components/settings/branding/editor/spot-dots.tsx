"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { PRODUCT } from "@/lib/branding/current";
import { cn } from "@/lib/utils";
import { SpotFields, type FieldsProps } from "./fields";
import {
  SPOTS,
  SPOT_DOCS,
  SPOT_FIELDS,
  dotCenter,
  resetSpot,
  spotIsDefault,
  type Side,
  type SpotId,
  type Surface,
} from "./spots";

// `mail`: the dot sits on the email itself, which is always light.
type Point = { x: number; y: number; mail?: boolean };
type Box = { left: number; top: number; right: number; bottom: number };

const ATTR: Record<SpotId, string> = {
  tab: "tab",
  logo: "logo",
  links: "links",
  poweredBy: "powered-by",
  sender: "sender",
  signature: "signature",
};

// The drawn part of an element: a truncated or full-width box hugs its text instead.
function drawnBox(el: Element): DOMRect | null {
  const own = el.getBoundingClientRect();
  if (own.width === 0 && own.height === 0) return null;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  const ink = range.getBoundingClientRect();
  if (ink.width === 0 || ink.height === 0) return own;
  const left = Math.max(own.left, ink.left);
  const right = Math.min(own.right, ink.right);
  const top = Math.max(own.top, ink.top);
  const bottom = Math.min(own.bottom, ink.bottom);
  return right > left && bottom > top
    ? new DOMRect(left, top, right - left, bottom - top)
    : own;
}

function measure(stage: HTMLElement, surface: Surface) {
  const base = stage.getBoundingClientRect();
  const found = new Map<string, { box: Box; side?: Side; mail: boolean }>();
  const scan = (root: ParentNode, dx: number, dy: number, k: number) => {
    const mail = root !== stage;
    for (const el of root.querySelectorAll<HTMLElement>("[data-brand-spot]")) {
      const id = el.dataset.brandSpot!;
      if (found.has(id)) continue;
      const r =
        "brandWhole" in el.dataset ? el.getBoundingClientRect() : drawnBox(el);
      if (!r) continue;
      found.set(id, {
        box: {
          left: dx + r.left * k,
          top: dy + r.top * k,
          right: dx + r.right * k,
          bottom: dy + r.bottom * k,
        },
        side: el.dataset.brandSide as Side | undefined,
        mail,
      });
    }
  };
  scan(stage, -base.left, -base.top, 1);
  for (const frame of stage.querySelectorAll("iframe")) {
    const doc = frame.contentDocument;
    if (!doc?.body || !frame.clientWidth) continue;
    const fr = frame.getBoundingClientRect();
    scan(
      doc,
      fr.left - base.left,
      fr.top - base.top,
      fr.width / frame.clientWidth,
    );
  }
  const out: Partial<Record<SpotId, Point>> = {};
  for (const { id, side } of SPOTS[surface]) {
    const hit = found.get(ATTR[id]);
    if (hit)
      out[id] = {
        ...dotCenter(hit.box, hit.side ?? side, base),
        ...(hit.mail && { mail: true }),
      };
  }
  return out;
}

/** Where each dot of the surface goes, re-read every frame the preview moves. */
export function useSpotPositions(
  stage: React.RefObject<HTMLElement | null>,
  surface: Surface,
  enabled: boolean,
) {
  const [positions, setPositions] = React.useState<
    Partial<Record<SpotId, Point>>
  >({});
  React.useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    let last = "";
    const tick = () => {
      if (stage.current) {
        const next = measure(stage.current, surface);
        const key = JSON.stringify(next);
        if (key !== last) {
          last = key;
          setPositions(next);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [stage, surface, enabled]);
  return positions;
}

export function useSpotTitle() {
  const t = useTranslations("platform.branding.editor.spot");
  return (id: SpotId) =>
    id === "poweredBy" ? t("poweredBy", { product: PRODUCT }) : t(id);
}

export function SpotDots({
  surface,
  positions,
  active,
  onActive,
  fields,
  theme,
}: {
  theme: "light" | "dark";
  surface: Surface;
  positions: Partial<Record<SpotId, Point>>;
  active: SpotId | null;
  onActive: (spot: SpotId | null) => void;
  fields: FieldsProps;
}) {
  const t = useTranslations("platform.branding.editor");
  const title = useSpotTitle();
  return SPOTS[surface].map(({ id, side }) => {
    const at = positions[id];
    if (!at) return null;
    const open = active === id;
    const problem = SPOT_FIELDS[id].some((k) => k in fields.problems);
    return (
      <Popover
        key={id}
        open={open}
        onOpenChange={(o) => onActive(o ? id : null)}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t("edit", { spot: title(id) })}
            style={{ left: at.x, top: at.y }}
            className={cn(
              theme === "dark" && !at.mail ? "dark" : "force-light",
              "pointer-events-auto absolute size-4 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full shadow-[0_0_0_3px_var(--background)] transition-[transform,box-shadow] outline-none hover:scale-125 focus-visible:shadow-[0_0_0_3px_var(--background),0_0_0_5px_var(--ring)]",
              problem ? "bg-destructive" : "bg-foreground",
              open &&
                "scale-125 shadow-[0_0_0_3px_var(--background),0_0_0_5px_var(--foreground)]",
            )}
          />
        </PopoverTrigger>
        <PopoverContent
          // Beside the dot, never over the page it points at.
          side={side === "left" ? "left" : "right"}
          align="start"
          sideOffset={14}
          alignOffset={-18}
          collisionPadding={12}
          className="w-80 md:bg-popover md:backdrop-blur-none"
        >
          <SpotCard id={id} fields={fields} />
        </PopoverContent>
      </Popover>
    );
  });
}

/** One dot's title, fields, reset and manual link: the popover and the phone row share it. */
export function SpotCard({
  id,
  fields,
  heading = true,
}: {
  id: SpotId;
  fields: FieldsProps;
  heading?: boolean;
}) {
  const t = useTranslations("platform.branding.editor");
  const title = useSpotTitle();
  const v = fields.value;
  return (
    <div className="space-y-4">
      {heading && <h3 className="text-sm font-semibold">{title(id)}</h3>}
      <SpotFields spot={id} {...fields} />
      <div className="flex items-center justify-between gap-3">
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2 text-muted-foreground"
          disabled={spotIsDefault(v, id)}
          onClick={() => {
            const next = resetSpot(v, id);
            for (const k of SPOT_FIELDS[id]) fields.set(k, next[k]);
          }}
        >
          <RotateCcw className="size-4" />
          {t("reset")}
        </Button>
        <DocsLink topic={SPOT_DOCS[id]} className="text-sm" />
      </div>
    </div>
  );
}
