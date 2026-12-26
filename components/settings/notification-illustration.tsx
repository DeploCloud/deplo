import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";

import { FlatArt, Glyph, INK, Plate, Words } from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { loop } from "@/components/art/moves";
import { CHANNEL_BRAND } from "@/components/settings/channel-brand";
import type { NotificationChannel } from "@/lib/types/notification";

const ALERTS: { channel: NotificationChannel; w: number; opacity: number }[] = [
  { channel: "discord", w: 344, opacity: 1 },
  { channel: "telegram", w: 312, opacity: 0.72 },
  { channel: "email", w: 280, opacity: 0.45 },
];

// Two quick swings, then a long rest.
const RING = loop(
  "ring",
  { rotate: [0, 12, -10, 7, -4, 0, 0] },
  {
    duration: 5,
    times: [0, 0.03, 0.07, 0.11, 0.15, 0.19, 1],
    ease: "easeInOut",
  },
  { rotate: 0 },
);

/** A phone ringing, three alerts stacked on it, the newest first. */
export function NotificationIllustration({
  className,
}: {
  className?: string;
}) {
  const t = useTranslations("integrations.notifications.illustration");
  return (
    <FlatArt label={t("art")} view="0 0 432 440" className={className}>
      <Plate x={108} y={6} w={216} h={428} q={36} />
      <Plate
        x={116}
        y={14}
        w={200}
        h={412}
        q={29}
        ink={INK.faint}
        fill={INK.page}
      />
      <Words x={193} y={30.5} w={46} h={11} ink={INK.fill} />
      <Words x={189} y={412.75} w={54} h={3.5} ink={INK.faint} />
      <Moving move={RING}>
        <Glyph icon={Bell} x={216} y={102} size={56} />
      </Moving>
      <circle
        data-scale=""
        cx={233}
        cy={83}
        r={6.5}
        fill={INK.strong}
        stroke={INK.page}
        strokeWidth={4}
        paintOrder="stroke"
      />
      {ALERTS.map(({ channel, w, opacity }, i) => {
        const Icon = CHANNEL_BRAND[channel].icon;
        const x = 216 - w / 2;
        const y = 176 + i * 78;
        return (
          <g key={channel}>
            <rect x={x} y={y} width={w} height={64} rx={18} fill={INK.page} />
            <g opacity={opacity}>
              <Plate x={x} y={y} w={w} h={64} q={18} />
              <rect
                x={x + 13}
                y={y + 12}
                width={40}
                height={40}
                rx={10}
                fill={INK.faint}
              />
              {Icon && (
                <svg
                  x={x + 22.5}
                  y={y + 21.5}
                  width={21}
                  height={21}
                  viewBox="0 0 24 24"
                  style={{ color: INK.strong }}
                >
                  <Icon />
                </svg>
              )}
              <Words x={x + 68} y={y + 23} w={w * 0.44} h={6} ink={INK.text} />
              <Words x={x + 68} y={y + 40} w={w * 0.3} h={6} />
            </g>
          </g>
        );
      })}
    </FlatArt>
  );
}
