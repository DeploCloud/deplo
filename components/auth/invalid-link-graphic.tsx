import { useTranslations } from "next-intl";

import { BAD, FlatArt, Line, Tube } from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { blink } from "@/components/art/moves";

/** A chain with its link snapped in the middle. */
export function InvalidLinkGraphic({ className }: { className?: string }) {
  const t = useTranslations("auth");
  return (
    <FlatArt
      label={t("invalidLinkArt")}
      view="44 24 152 112"
      className={className}
    >
      <g transform="rotate(-32 120 80)">
        <Tube d="M98 62H70A18 18 0 0 0 70 98H98" />
        <Tube d="M142 62H170A18 18 0 0 1 170 98H142" />
        <Tube d="M88 80H106" />
        <Tube d="M134 80H152" />
      </g>
      <Moving move={blink()}>
        <Line
          d="M112 44L106 32M124 42V28M128 118L134 130M116 119V132"
          ink={BAD}
          width={1.5}
        />
      </Moving>
    </FlatArt>
  );
}
