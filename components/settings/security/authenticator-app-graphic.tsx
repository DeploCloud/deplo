import { useTranslations } from "next-intl";

import { FlatArt, INFO, INK, Plate } from "@/components/art/flat";

/** A phone showing the code of the moment and the time it has left. */
export function AuthenticatorAppGraphic({ className }: { className?: string }) {
  const t = useTranslations("security.art");
  return (
    <FlatArt label={t("phone")} view="44 4 152 152" className={className}>
      <Plate x={78} y={6} w={84} h={148} q={14} fill={INK.page} />
      <circle cx={120} cy={56} r={22} stroke={INK.line} strokeWidth={2} />
      <path d="M120 34a22 22 0 1 1 -21 28.8" stroke={INFO} strokeWidth={2} />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <rect
          key={i}
          x={92 + (i % 3) * 20}
          y={98 + Math.floor(i / 3) * 22}
          width={16}
          height={14}
          rx={4}
          fill={INK.text}
        />
      ))}
    </FlatArt>
  );
}
