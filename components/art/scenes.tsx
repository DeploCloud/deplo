import { ArrowUp, CloudOff, Zap } from "lucide-react";

import {
  BAD,
  Dot,
  FlatArt,
  Glyph,
  INFO,
  INK,
  Line,
  LIVE,
  Plate,
  Rack,
  Tile,
  Tube,
  WARN,
  Window,
  Words,
  Padlock,
  Plug,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { blink, drift, loop } from "@/components/art/moves";
import { BrandMark } from "@/components/brand/brand-logo";

// Whole-page states. Each one sits over its own title, so it is decorative and carries no label.

const NEEDLE = loop(
  "needle",
  { rotate: [-14, 50, -60, -14] },
  { duration: 5, times: [0, 0.3, 0.6, 1], ease: "easeInOut" },
  { rotate: -14 },
);
const SPIN = loop(
  "spin",
  { rotate: [0, 360] },
  { duration: 1.6, ease: "linear" },
  { rotate: 0 },
);

type Size = { className?: string };

/** 404, its zero a compass that finds no north. */
export function NotFoundGraphic({ className }: Size) {
  return (
    <FlatArt view="24 40 192 80" className={className}>
      <Tube d="M62 48L36 92H74M62 78V112" />
      <Tube d="M192 48L166 92H204M192 78V112" />
      <circle cx={120} cy={80} r={31} fill={INK.fill} stroke={INK.text} />
      <circle
        cx={120}
        cy={80}
        r={24}
        stroke={INK.line}
        strokeDasharray="1.5 6"
      />
      <Moving move={NEEDLE}>
        {/* Squares the needle's box on the dial, so it turns about the middle. */}
        <circle cx={120} cy={80} r={24} />
        <path d="M133 62L125 84L115 76Z" fill={INFO} />
        <path d="M107 98L115 76L125 84Z" fill={INK.line} />
      </Moving>
      <circle cx={120} cy={80} r={2.8} fill={INK.page} />
    </FlatArt>
  );
}

/** A page torn in two. */
export function PageErrorGraphic({ className }: Size) {
  return (
    <FlatArt view="30 18 180 121" className={className}>
      <g fill={INK.fill} stroke={INK.line}>
        <path d="M34 28Q34 20 42 20H112L104 44L118 62L102 84L114 104L106 132H42Q34 132 34 124Z" />
        <path d="M126 26H198Q206 26 206 34V130Q206 138 198 138H120L128 110L116 90L132 68L118 50Z" />
      </g>
      <Line d="M34 36H107M122 42H206" />
      {[0, 1, 2].map((i) => (
        <Dot key={i} x={44 + i * 7} y={28} r={1.8} ink={INK.line} />
      ))}
      <Words x={46} y={53} w={40} ink={INK.faint} />
      <Words x={46} y={65} w={50} ink={INK.faint} />
      <Words x={46} y={77} w={30} ink={INK.faint} />
      <Words x={150} y={121} w={40} ink={INK.faint} />
      <g transform="translate(171 82) scale(1.2)" data-scale="">
        <path d="M0 -13L15 12H-15Z" fill={WARN} stroke={WARN} strokeWidth={3} />
        <path d="M0 -5V4" stroke={INK.page} strokeWidth={2} />
        <circle cy={9} r={1.7} fill={INK.page} />
      </g>
    </FlatArt>
  );
}

/** The new version of a page loading over the old one. */
export function PageUpdatingGraphic({ className }: Size) {
  return (
    <FlatArt view="22 14 194 130" className={className}>
      <Window x={26} y={18} w={130} h={92} dash="3 3.5" />
      <Window x={62} y={46} w={150} h={94} ink={INK.text} />
      <circle cx={137} cy={100} r={22} stroke={INK.faint} strokeWidth={2.25} />
      <Moving move={SPIN}>
        <circle
          cx={137}
          cy={100}
          r={22}
          stroke={LIVE}
          strokeWidth={2.25}
          pathLength={100}
          strokeDasharray="30 100"
        />
      </Moving>
      <Glyph
        icon={ArrowUp}
        x={137}
        y={100}
        size={20}
        ink={INK.strong}
        width={1.75}
      />
    </FlatArt>
  );
}

/** A server with its plug out of the wall. */
export function PanelDownGraphic({ className }: Size) {
  return (
    <FlatArt view="10 40 212 102" className={className}>
      <Line d="M14 138H218" ink={INK.faint} />
      <Rack x={34} w={64} units={5} lit={0} />
      <Line d="M98 118H124C134 118 132 100 142 100" />
      <Moving move={drift(5, 0)}>
        <Plug x={142} y={100} dir={1} prongs />
      </Moving>
      <Plate x={184} y={82} w={34} h={36} />
      <Line d="M196 96v8M206 96v8" ink={BAD} />
    </FlatArt>
  );
}

/** A team's page behind a lock that asks for a code. */
export function TwoFactorLockGraphic({ className }: Size) {
  return (
    <FlatArt view="20 22 200 106" className={className}>
      {[24, 156].map((x) =>
        [26, 80].map((y) => (
          <g key={`${x} ${y}`}>
            <Plate x={x} y={y} w={60} h={44} dash="3 3.5" />
            <Words x={x + 10} y={y + 17} w={y === 26 ? 26 : 34} />
          </g>
        )),
      )}
      <Plate x={68} y={22} w={104} h={110} q={14} ink="none" fill={INK.page} />
      <Plate x={78} y={32} w={84} h={90} q={8} ink={INK.text} />
      <Padlock x={120} y={68} scale={1.3} ink={INFO} />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Line
          key={i}
          d={`M${88.5 + i * 11.5} 106h6`}
          ink={i < 2 ? INFO : INK.line}
          width={2}
        />
      ))}
    </FlatArt>
  );
}

/** An empty rack, switched off. */
export function NoServicesGraphic({ className }: Size) {
  return (
    <FlatArt view="10 26 220 116" className={className}>
      <Line d="M14 138H226" ink={INK.faint} />
      <Rack x={88} w={64} units={6} lit={0} dash="2.5 3" />
      <Plate x={92} y={58} w={56} h={44} q={22} ink="none" fill={INK.page} />
      <Glyph icon={CloudOff} x={120} y={80} size={34} />
    </FlatArt>
  );
}

function Door({
  x,
  w,
  h,
  shut = false,
}: {
  x: number;
  w: number;
  h: number;
  shut?: boolean;
}) {
  const y = 270 - h;
  return (
    <g opacity={shut ? 1 : 0.5}>
      <Plate x={x} y={y} w={w} h={h} q={8} fill={INK.page} />
      <Plate x={x + 9} y={y + 9} w={w - 18} h={h - 9} q={4} />
      <Words x={x + 26} y={y + 36} w={w - 52} h={5} />
      <Words x={x + 26} y={y + 50} w={(w - 52) * 0.6} h={5} ink={INK.faint} />
      <circle
        cx={x + w - 24}
        cy={y + h * 0.56}
        r={5}
        stroke={INK.text}
        fill={INK.page}
      />
      {!shut && <Line d={`M${x + 9} ${y + 9}V270`} ink={INK.text} />}
    </g>
  );
}

/** A corridor of teams: the ones beside stand ajar, this one is locked. */
export function LockedDoorGraphic({ className }: Size) {
  return (
    <FlatArt view="0 20 520 254" className={className}>
      <Line d="M0 270H520" />
      <Door x={16} w={112} h={190} />
      <Door x={392} w={112} h={190} />
      <Door x={164} w={150} h={246} shut />
      <Plate x={334} y={136} w={34} h={56} q={8} fill={INK.page} />
      <Moving move={blink()}>
        <Dot x={351} y={152} r={5} ink={BAD} />
      </Moving>
      <Words x={343} y={169.75} w={16} h={3.5} />
      <Words x={343} y={178.75} w={16} h={3.5} />
      <path d="M229 140v-8a10 10 0 0 1 20 0v8" stroke={INK.text} />
      <Plate x={222} y={140} w={34} h={28} ink={INK.text} fill={INK.page} />
      <Dot x={239} y={154} r={3} />
    </FlatArt>
  );
}

/** An app and this Deplo, unplugged. */
export function UnpluggedGraphic({ className }: Size) {
  return (
    <FlatArt view="12 17 416 96" className={className}>
      <Moving move={drift(-5, 0)}>
        <Line d="M100 65H164" />
        <Plug x={164} y={65} dir={1} scale={1.85} prongs />
      </Moving>
      <Moving move={drift(5, 0)}>
        <Line d="M340 65H276" />
        <Plug x={276} y={65} dir={-1} scale={1.85} />
      </Moving>
      <Line
        d="M217 26l6 12M235 26l-6 12M217 104l6 -12M235 104l-6 -12"
        ink={BAD}
      />
      <Tile x={60} y={65} size={92} icon={Zap} />
      <Tile x={380} y={65} size={92} ink={INK.text} />
      <foreignObject x={355} y={40} width={50} height={50}>
        <BrandMark size={50} />
      </foreignObject>
    </FlatArt>
  );
}
