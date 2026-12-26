import { useTranslations } from "next-intl";

import {
  BAD,
  Dot,
  FlatArt,
  INK,
  LIVE,
  Line,
  Plate,
  Words,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { blink } from "@/components/art/moves";

const LINES = [176, 220, 128, 204, 96, 168, 60];
const LEFT = [70, 52, 78, 44, 62];
const RIGHT = [66, 48, 78, 52, 60];
const FAILED = 3;

/** One log in front of two others: a line that went wrong and a cursor still writing. */
export function LogsGraphic({ className }: { className?: string }) {
  const t = useTranslations("app.logs");
  return (
    <FlatArt label={t("art")} view="0 0 560 250" className={className}>
      <g opacity={0.5}>
        {[14, 356].map((x) => (
          <Plate key={x} x={x} y={52} w={190} h={150} q={14} fill={INK.page} />
        ))}
        {LEFT.map((w, i) => (
          <Words key={i} x={34} y={86.5 + i * 21} w={w} h={5} ink={INK.faint} />
        ))}
        {RIGHT.map((w, i) => (
          <Words
            key={i}
            x={518 - w}
            y={86.5 + i * 21}
            w={w}
            h={5}
            ink={INK.faint}
          />
        ))}
      </g>

      <Plate x={110} y={14} w={340} h={222} q={18} fill={INK.page} />
      <path
        d="M110 46V32a18 18 0 0 1 18 -18H432a18 18 0 0 1 18 18V46Z"
        fill={INK.fill}
      />
      <Line d="M110 46V32a18 18 0 0 1 18 -18H432a18 18 0 0 1 18 18V46H110" />
      {[0, 1, 2].map((i) => (
        <Dot key={i} x={130 + i * 13} y={30} r={3.4} ink={INK.line} />
      ))}
      {LINES.map((w, i) => {
        const last = i === LINES.length - 1;
        return (
          <g key={i}>
            <Dot
              x={136}
              y={70 + i * 23}
              r={3}
              ink={i === FAILED ? BAD : last ? LIVE : INK.line}
            />
            <Words
              x={152}
              y={70 + i * 23}
              w={w}
              h={6}
              ink={i === FAILED ? BAD : i % 2 ? INK.faint : INK.line}
            />
          </g>
        );
      })}
      <Moving move={blink()}>
        <rect x={218} y={200} width={8} height={16} rx={2} fill={LIVE} />
      </Moving>
    </FlatArt>
  );
}
