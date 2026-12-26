import { Fingerprint, ShieldCheck, Smartphone } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Dot,
  DOTTED,
  FlatArt,
  Glyph,
  INK,
  LIVE,
  Line,
  Plate,
  Tile,
} from "@/components/art/flat";

/** What a sign-in goes through, left to right: password, phone, passkey, and the shield they add up to. */
export function SecurityGraphic({
  twoFactor,
  passkey,
  className,
}: {
  twoFactor: boolean;
  passkey: boolean;
  className?: string;
}) {
  const t = useTranslations("security.art");
  const strong = twoFactor && passkey;
  const count = 1 + Number(twoFactor) + Number(passkey);
  const step = (on: boolean) => ({
    ink: INK.line,
    dash: on ? undefined : "5 6",
    fill: on ? INK.fill : INK.page,
    iconInk: on ? INK.strong : INK.line,
  });
  return (
    <FlatArt
      label={t("steps", { count })}
      view="0 0 640 112"
      className={className}
    >
      <Line d="M104 56H184" dash={twoFactor ? undefined : DOTTED} />
      <Line d="M280 56H360" dash={passkey ? undefined : DOTTED} />
      <Line d="M456 56H536" dash={strong ? undefined : DOTTED} />
      <Plate x={8} y={8} w={96} h={96} q={22} />
      {[0, 1, 2, 3].map((i) => (
        <Dot key={i} x={34.5 + i * 14.3} y={56} r={4} ink={INK.strong} />
      ))}
      <Tile x={232} y={56} size={96} icon={Smartphone} {...step(twoFactor)} />
      <Tile x={408} y={56} size={96} icon={Fingerprint} {...step(passkey)} />
      <Plate
        x={536}
        y={8}
        w={96}
        h={96}
        q={22}
        ink={strong ? LIVE : INK.line}
        fill={strong ? `color-mix(in srgb, ${LIVE} 9%, ${INK.page})` : INK.page}
      />
      <Glyph
        icon={ShieldCheck}
        x={584}
        y={56}
        size={44}
        ink={strong ? LIVE : INK.text}
      />
    </FlatArt>
  );
}
