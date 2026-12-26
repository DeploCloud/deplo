import { useTranslations } from "next-intl";

import {
  Badge,
  DOTTED,
  Dot,
  FlatArt,
  INFO,
  INK,
  LIVE,
  Line,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { march, wave } from "@/components/art/moves";
import { MARK_PATH } from "@/components/logo";
import { GLOBE, GRID, LAND, PINS, ROUTES } from "./update-globe";
import { ArrowUp } from "lucide-react";

/** The world: a release that has landed in places, is landing in one and is on its way to the next. */
export function UpdateGraphic({ className }: { className?: string }) {
  const t = useTranslations("platform.updates");
  const { x, y, r } = GLOBE;
  const [nowX, nowY] = PINS.now;
  const [nextX, nextY] = PINS.next;
  return (
    <FlatArt
      label={t("art", { product: "Deplo" })}
      view="0 12 432 372"
      className={className}
    >
      <circle cx={x} cy={y} r={r} fill={INK.page} stroke={INK.line} />
      <path d={GRID} stroke={INK.faint} strokeWidth={1} />
      <g data-scale="" stroke={INK.line}>
        {LAND.map(({ width, d }) => (
          <path key={width} d={d} strokeWidth={width} />
        ))}
      </g>

      {ROUTES.done.map((d) => (
        <Line key={d} d={d} ink={LIVE} />
      ))}
      <Line d={ROUTES.now} ink={INFO} />
      {ROUTES.next.map((d) => (
        <Moving key={d} move={march(6.1, 0.8)}>
          <Line d={d} ink={INK.text} dash={DOTTED} />
        </Moving>
      ))}

      {PINS.done.map(([px, py]) => (
        <Badge key={px} x={px} y={py} r={11} />
      ))}
      <circle cx={nextX} cy={nextY} r={9} fill={INK.page} stroke={INK.line} />
      <Dot x={nextX} y={nextY} r={3} />
      <Moving move={wave()}>
        <circle cx={nowX} cy={nowY} r={14} stroke={INFO} />
      </Moving>
      <Badge x={nowX} y={nowY} r={14} ink={INFO} icon={ArrowUp} />

      <g transform={`translate(${x - 29} ${y - 30}) scale(2.32)`} data-scale="">
        <path
          d={MARK_PATH}
          fill={INK.page}
          stroke={INK.page}
          strokeWidth={14}
        />
        <path d={MARK_PATH} fill={INK.strong} opacity={0.38} />
      </g>
    </FlatArt>
  );
}
