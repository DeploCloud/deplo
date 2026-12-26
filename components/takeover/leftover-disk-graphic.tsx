import { useTranslations } from "next-intl";

import {
  FlatArt,
  INK,
  Line,
  Plate,
  WARN,
  Dot,
  Words,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { blink } from "@/components/art/moves";
import { cn } from "@/lib/utils";

const CRATES = [
  [62, 58],
  [90, 58],
  [76, 32],
];

/** A disk still holding what the old panel left on it. */
export function LeftoverDiskGraphic({ className }: { className?: string }) {
  const t = useTranslations("takeover");
  return (
    <FlatArt
      label={t("leftoverDiskArt")}
      view="20 24 200 122"
      className={cn("h-auto w-full", className)}
    >
      <Line d="M24 138H216" ink={INK.faint} />
      <Plate x={44} y={84} w={152} h={54} q={7} />
      <Words x={56} y={99} w={56} h={2.5} />
      <Words x={56} y={108} w={36} h={2.5} ink={INK.faint} />
      <Plate x={54} y={119} w={132} h={9} q={4.5} fill={INK.page} />
      <rect x={54} y={119} width={86} height={9} rx={4.5} fill={WARN} />
      <Moving move={blink()}>
        <Dot x={183} y={98} r={3} ink={WARN} />
      </Moving>
      {CRATES.map(([x, y]) => (
        <g key={x} stroke={INK.line}>
          <rect x={x} y={y} width={25} height={24} rx={3} fill={INK.fill} />
          <path d={`M${x + 9} ${y}v8h7v-8`} />
        </g>
      ))}
      <Line d="M150 70h12M150 58h20M150 46h28" ink={INK.faint} />
    </FlatArt>
  );
}
