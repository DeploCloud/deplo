import { useTranslations } from "next-intl";
import {
  Box,
  Decal,
  FaceRect,
  IsoArt,
  IsoGrid,
  UNIT,
  fit,
  floor,
  type BoxShape,
} from "@/components/iso/iso";
import { Iso, KeepTime } from "@/components/iso/iso-motion";
import { loop, track } from "@/components/iso/moves";
import { cn } from "@/lib/utils";

// The pane's visible base edges sit on whole steps (x = 3, y = 1), so a grid backdrop runs along them.
const FLOOR: BoxShape = { at: [-0.2, 0.2, 0], size: [3.4, 1.6, 0] };
const PANE: BoxShape = { at: [0, 0.7, 0], size: [3, 0.3, 2.1] };
const SCREEN = { u: [0.04, 0.96], v: [0.05, 0.8] } as const;

// Rows top to bottom; the caret rests on the fourth, under the written lines.
const ROWS = [0.66, 0.5, 0.34, 0.18];
const LENGTHS = [0.5, 0.68, 0.38];

// Three lines land one after another, hold, and clear with the buffer.
const line = (delay: number) =>
  loop(
    "line",
    { y: [4, 4, 0, 0, 0, 0], opacity: [0, 0, 1, 1, 0, 0] },
    {
      duration: 6,
      times: [0, 0.08, 0.14, 0.72, 0.78, 1],
      ease: "easeOut",
      delay,
    },
    { y: 0, opacity: 1 },
  );

// The caret blinks on or off, never a fade, and steps down a row (18.6px) per line that lands.
const CARET = loop(
  "caret",
  {
    y: [-55.9, -55.9, -37.3, -37.3, -18.6, -18.6, 0, 0, -55.9, -55.9],
    opacity: [1, 1, 0, 0],
  },
  {
    duration: 6,
    times: [0, 0.13, 0.14, 0.2, 0.21, 0.27, 0.28, 0.84, 0.85, 1],
    ease: "linear",
    opacity: track([0, 0.5, 0.5, 1], { duration: 1.1 }),
  },
  { y: 0, opacity: 1 },
);

export function LogsGraphic({
  grid = false,
  className,
}: {
  grid?: boolean;
  className?: string;
}) {
  const t = useTranslations("app.logs");
  return (
    <KeepTime>
      <IsoArt
        label={t("art")}
        view={fit([FLOOR, PANE])}
        className={cn("size-32", className)}
      >
        {grid ? (
          <IsoGrid at={[1.5, 1, 0]} radius={380} />
        ) : (
          <Box {...FLOOR} tone={floor} />
        )}
        <Box {...PANE}>
          <FaceRect box={PANE} face="left" {...SCREEN} fill="var(--terminal)" />
          <Decal face="left" at={[0, 1, 2.1]}>
            {[0.14, 0.24, 0.34].map((x) => (
              <circle
                key={x}
                cx={x * UNIT}
                cy={0.1 * 2.1 * UNIT}
                r={0.035 * UNIT}
                className="fill-ring"
                stroke="none"
              />
            ))}
          </Decal>
          {LENGTHS.map((length, i) => (
            <Iso key={i} move={line(i * 0.4)}>
              <FaceRect
                box={PANE}
                face="left"
                u={[0.08, 0.11]}
                v={[ROWS[i] - 0.03, ROWS[i] + 0.03]}
                fill="var(--success)"
              />
              <FaceRect
                box={PANE}
                face="left"
                u={[0.15, 0.15 + length]}
                v={[ROWS[i] - 0.02, ROWS[i] + 0.02]}
                fill="var(--muted-foreground)"
              />
            </Iso>
          ))}
          <Iso move={CARET}>
            <FaceRect
              box={PANE}
              face="left"
              u={[0.08, 0.11]}
              v={[ROWS[3] - 0.04, ROWS[3] + 0.04]}
              fill="var(--success)"
            />
          </Iso>
        </Box>
      </IsoArt>
    </KeepTime>
  );
}
