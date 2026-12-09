import { useTranslations } from "next-intl";
import {
  Box,
  Decal,
  IsoArt,
  Path,
  Ring,
  UNIT,
  fit,
  floor,
  plain,
  tone,
  type BoxShape,
  type P,
  type Tone,
} from "@/components/iso/iso";
import { Iso } from "@/components/iso/iso-motion";
import { MARCH, loop, track } from "@/components/iso/moves";
import { DEPLO, Mark } from "@/components/iso/parts";

// Two windows in one screen row (the new one steps +x and -y), joined on the floor.
const OLD_PAD: BoxShape = { at: [-0.2, -0.4, 0], size: [2.2, 1, 0] };
const OLD: BoxShape = { at: [0, 0, 0], size: [1.8, 0.2, 1.3] };
const NEW_PAD: BoxShape = { at: [2.4, -3, 0], size: [2.2, 1, 0] };
const NEW: BoxShape = { at: [2.6, -2.6, 0], size: [1.8, 0.2, 1.3] };
const WIRE: P[] = [
  [2, 0.1, 0],
  [2.6, 0.1, 0],
  [2.6, -2, 0],
];

const W = 1.8 * UNIT;

function Window({
  box,
  tone: t,
  ink,
  pill,
}: {
  box: BoxShape;
  tone: Tone;
  ink: string;
  pill: string;
}) {
  const [x, y, z] = box.at;
  return (
    <Box {...box} tone={t}>
      <Decal face="left" at={[x, y + box.size[1], z + box.size[2]]}>
        <g stroke="none" fill={ink}>
          <path d={`M0 16H${W}`} stroke={ink} strokeWidth="1.5" />
          {[8, 15, 22].map((cx) => (
            <circle key={cx} cx={cx} cy={8} r={2.5} />
          ))}
          <rect x={32} y={4} width={46} height={8} rx={4} fill={pill} />
          <rect x={10} y={30} width={60} height={5} rx={2.5} />
          <rect x={10} y={42} width={42} height={5} rx={2.5} />
        </g>
      </Decal>
    </Box>
  );
}

// A packet leaves the old address and follows the wire to the new one.
const PACKET = loop(
  "packet",
  {
    x: [0, 28.8, 129.6, 129.6],
    y: [0, 16.6, -41.6, -41.6],
    opacity: [0, 1, 1, 0, 0],
  },
  {
    duration: 3.2,
    times: [0, 0.3, 0.55, 1],
    ease: "easeInOut",
    opacity: track([0, 0.08, 0.55, 0.63, 1]),
  },
  { opacity: 0 },
);

// The new address answers the arrival with a ring.
const RING = loop(
  "ring",
  { scale: [0.8, 0.8, 1.3, 1.3], opacity: [0, 0, 1, 0, 0] },
  {
    duration: 3.2,
    times: [0, 0.54, 0.9, 1],
    ease: "easeOut",
    opacity: track([0, 0.54, 0.6, 0.9, 1]),
  },
  { opacity: 0 },
);

export function PanelMoveGraphic() {
  const t = useTranslations("platform.impact");
  return (
    <IsoArt
      label={t("art")}
      view={fit(
        [OLD_PAD, OLD, NEW_PAD, NEW, { at: [2, 0, 0], size: [0.6, 0.4, 0] }],
        10,
      )}
      className="h-24 w-auto max-w-full sm:h-28"
    >
      <Box {...OLD_PAD} tone={floor} />
      <Box {...NEW_PAD} tone={floor} />
      <Iso move={RING}>
        <Ring {...NEW_PAD} color="var(--success)" />
      </Iso>
      <Iso move={MARCH}>
        <Path
          points={WIRE}
          stroke="var(--ring)"
          strokeWidth="1.5"
          strokeDasharray="6 2"
        />
      </Iso>
      <Iso move={PACKET}>
        <Box
          at={[1.85, -0.05, 0]}
          size={[0.3, 0.3, 0.3]}
          tone={tone("var(--warning)")}
        />
      </Iso>

      <Window
        box={OLD}
        tone={plain}
        ink="var(--ring)"
        pill="var(--muted-foreground)"
      />
      <Window box={NEW} tone={DEPLO} ink={DEPLO.right} pill="var(--success)" />
      <Mark at={[3.95, -2.4, 0.55]} size={0.32} />
    </IsoArt>
  );
}
