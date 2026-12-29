import { useTranslations } from "next-intl";

import {
  Dot,
  FlatArt,
  INK,
  LIVE,
  Line,
  Plate,
  Words,
} from "@/components/art/flat";

/** A password plus the code on a phone, and the shield the two make. */
export function TwoFactorGraphic({ className }: { className?: string }) {
  const t = useTranslations("account.art");
  return (
    <FlatArt label={t("twoFactor")} view="8 42 224 76" className={className}>
      <Plate x={12} y={62} w={74} h={36} />
      {[0, 1, 2, 3, 4].map((i) => (
        <Dot key={i} x={27 + i * 11} y={80} r={3} />
      ))}
      <Line d="M98 80h12M104 74v12M172 76h10M172 84h10" ink={INK.text} />
      <Plate x={122} y={46} w={40} h={68} q={8} />
      <Words x={136} y={52} w={12} h={1.75} />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <rect
          key={i}
          x={129 + (i % 3) * 9.5}
          y={70 + Math.floor(i / 3) * 15}
          width={7}
          height={10}
          rx={2}
          fill={INK.text}
        />
      ))}
      <g transform="translate(210 80) scale(.95)">
        <path
          d="M0 -24C6 -19 14 -17 20 -17V0C20 13 10 20 0 25C-10 20 -20 13 -20 0V-17C-14 -17 -6 -19 0 -24Z"
          fill={LIVE}
        />
        <path
          data-scale=""
          d="M-8 0L-2 6L9 -6"
          stroke={INK.page}
          strokeWidth={2.75}
        />
      </g>
    </FlatArt>
  );
}
