import { useTranslations } from "next-intl";

import {
  FlatArt,
  INFO,
  INK,
  Padlock,
  Plate,
  Words,
} from "@/components/art/flat";

/** A name badge and the lock on it. */
export function AccountGraphic({ className }: { className?: string }) {
  const t = useTranslations("account.art");
  return (
    <FlatArt label={t("badge")} view="66 2 118 142" className={className}>
      <rect x={106} y={8} width={24} height={10} rx={4} fill={INK.line} />
      <Plate x={74} y={16} w={88} h={124} q={8} />
      <circle cx={118} cy={58} r={21} fill={INFO} />
      <circle cx={118} cy={52} r={7.5} fill={INK.page} />
      <path
        d="M104.5 71C105 62.5 111 60.5 118 60.5S131 62.5 131.5 71A21 21 0 0 1 104.5 71Z"
        fill={INK.page}
      />
      <Words x={92} y={97} w={52} h={2.5} />
      <Words x={102} y={109} w={32} h={2.5} />
      <Padlock x={162} y={122} scale={1.35} />
    </FlatArt>
  );
}
