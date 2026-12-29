import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";

import { FlatArt, Glyph, INFO, INK, Line, Plate } from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { drift, loop } from "@/components/art/moves";
import { CHANNEL_BRAND } from "@/components/settings/channel-brand";
import type {
  NotificationChannel,
  NotificationChannelInstance,
} from "@/lib/types/notification";

const BELL = { x: 330, y: 262 };
const DEPTH = 3;

/** Each channel's tile, and the two handles that bend its line from the bell. */
const SPOTS: {
  kind: NotificationChannel;
  x: number;
  y: number;
  size: number;
  tilt: number;
  bend: [number, number, number, number];
}[] = [
  { kind: "discord", x: 118, y: 92, size: 74, tilt: -10, bend: [250, 250, 230, 120] }, // prettier-ignore
  { kind: "email", x: 322, y: 58, size: 58, tilt: 7, bend: [300, 190, 350, 130] }, // prettier-ignore
  { kind: "slack", x: 536, y: 104, size: 80, tilt: 9, bend: [420, 250, 440, 130] }, // prettier-ignore
  { kind: "telegram", x: 582, y: 306, size: 62, tilt: -8, bend: [420, 280, 490, 340] }, // prettier-ignore
  { kind: "msteams", x: 444, y: 452, size: 70, tilt: 6, bend: [350, 350, 400, 380] }, // prettier-ignore
  { kind: "webhook", x: 208, y: 446, size: 60, tilt: -7, bend: [300, 340, 270, 370] }, // prettier-ignore
  { kind: "push", x: 62, y: 288, size: 66, tilt: 9, bend: [240, 270, 160, 320] }, // prettier-ignore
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

const STEPS = 12;
const TRAVEL = 0.45;

/** A dot running the line from the bell to its channel, then resting out of sight. */
function along({ x, y, bend: [ax, ay, bx, by] }: (typeof SPOTS)[number]) {
  const at = (from: number, a: number, b: number, to: number, i: number) => {
    const t = i / STEPS;
    const u = 1 - t;
    return Math.round(
      u ** 3 * from + 3 * u * u * t * a + 3 * u * t * t * b + t ** 3 * to,
    );
  };
  const steps = Array.from({ length: STEPS + 1 }, (_, i) => i);
  return {
    x: [...steps.map((i) => at(BELL.x, ax, bx, x, i)), x],
    y: [...steps.map((i) => at(BELL.y, ay, by, y, i)), y],
    opacity: [...steps.map((i) => (i === STEPS ? 0 : 1)), 0],
    times: [...steps.map((i) => (i / STEPS) * TRAVEL), 1],
  };
}

const RUNS = SPOTS.map((spot, i) => {
  const { times, ...frames } = along(spot);
  return loop(
    "alert",
    frames,
    { duration: 3.6, delay: i * 0.5, times, ease: "linear" },
    { opacity: 0 },
  );
});

/** A bell and every channel around it: the ones that are on are lit, and one added twice is a stack. */
export function NotificationIllustration({
  channels,
  className,
}: {
  channels: Pick<NotificationChannelInstance, "kind" | "enabled">[];
  className?: string;
}) {
  const t = useTranslations("integrations.notifications.illustration");
  const live = channels.some((c) => c.enabled);
  const spots = SPOTS.map((spot, i) => {
    const added = channels.filter((c) => c.kind === spot.kind);
    return {
      ...spot,
      run: RUNS[i],
      on: added.some((c) => c.enabled),
      behind: Math.min(Math.max(added.length, 1), DEPTH) - 1,
    };
  });
  return (
    <FlatArt label={t("art")} view="0 0 640 510" className={className}>
      <circle cx={BELL.x} cy={BELL.y} r={128} stroke={INK.faint} />
      <circle
        cx={BELL.x}
        cy={BELL.y}
        r={206}
        stroke={INK.faint}
        strokeDasharray="0.1 9"
        strokeWidth={2}
      />
      {spots.map(({ kind, x, y, bend: [ax, ay, bx, by], on }) => (
        <Line
          key={kind}
          d={`M${BELL.x} ${BELL.y}C${ax} ${ay} ${bx} ${by} ${x} ${y}`}
          ink={on ? INK.text : INK.line}
          dash={on ? undefined : "0.1 7"}
          width={on ? undefined : 2}
        />
      ))}
      {spots.map(
        ({ kind, on, run }) =>
          on && (
            <Moving key={kind} move={run}>
              <circle r={4} fill={INFO} />
            </Moving>
          ),
      )}
      {spots.map(({ kind, x, y, size, tilt, on, behind }, i) => {
        const Icon = CHANNEL_BRAND[kind].icon;
        const icon = size * 0.46;
        const tile = (ink: string) => (
          <Plate
            x={-size / 2}
            y={-size / 2}
            w={size}
            h={size}
            q={size * 0.22}
            ink={ink}
          />
        );
        return (
          <Moving key={kind} move={drift(0, i % 2 ? 5 : -5, 2.6 + i * 0.3)}>
            <g
              transform={`translate(${x} ${y}) rotate(${tilt})`}
              style={{ color: on ? INK.strong : INK.line }}
            >
              {Array.from({ length: behind }, (_, k) => behind - k).map((n) => (
                <g
                  key={n}
                  transform={`translate(${n * 9} ${n * -8}) rotate(${n * 6})`}
                >
                  {tile(on ? INK.line : INK.faint)}
                </g>
              ))}
              {tile(on ? INK.text : INK.faint)}
              {Icon && (
                <svg
                  x={-icon / 2}
                  y={-icon / 2}
                  width={icon}
                  height={icon}
                  viewBox="0 0 24 24"
                >
                  <Icon />
                </svg>
              )}
            </g>
          </Moving>
        );
      })}
      <Plate
        x={BELL.x - 66}
        y={BELL.y - 66}
        w={132}
        h={132}
        q={34}
        ink={live ? INK.text : INK.line}
      />
      {live ? (
        <>
          <Moving move={RING}>
            <Glyph icon={Bell} {...BELL} size={62} ink={INK.strong} />
          </Moving>
          <circle
            data-scale=""
            cx={BELL.x + 18.5}
            cy={BELL.y - 21}
            r={7.5}
            fill={INFO}
            stroke={INK.fill}
            strokeWidth={4.5}
            paintOrder="stroke"
          />
        </>
      ) : (
        <Glyph icon={Bell} {...BELL} size={62} />
      )}
    </FlatArt>
  );
}
