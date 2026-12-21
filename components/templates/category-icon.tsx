"use client";

import * as React from "react";

interface Paint {
  id: (key: string) => string;
  url: (key: string) => string;
}

function Grad({
  id,
  from,
  to,
  y1 = 2,
  y2 = 22,
}: {
  id: string;
  from: string;
  to: string;
  y1?: number;
  y2?: number;
}) {
  return (
    <linearGradient
      id={id}
      x1="0"
      x2="0"
      y1={y1}
      y2={y2}
      gradientUnits="userSpaceOnUse"
    >
      <stop stopColor={from} />
      <stop offset="1" stopColor={to} />
    </linearGradient>
  );
}

const spark = (cx: number, cy: number, r: number) => {
  const k = r * 0.2;
  return `M${cx} ${cy - r}Q${cx + k} ${cy - k} ${cx + r} ${cy}Q${cx + k} ${cy + k} ${cx} ${cy + r}Q${cx - k} ${cy + k} ${cx - r} ${cy}Q${cx - k} ${cy - k} ${cx} ${cy - r}Z`;
};

const line = {
  fill: "none",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const box = (p: Paint) => (
  <>
    <defs>
      <Grad id={p.id("a")} from="#e8c49a" to="#b7793a" y1={9} y2={21} />
      <Grad id={p.id("b")} from="#f3d9b5" to="#d4a26a" y1={4} y2={9.5} />
    </defs>
    <rect x="4" y="8.5" width="16" height="12" rx="1.8" fill={p.url("a")} />
    <rect x="2.5" y="4.5" width="19" height="5" rx="1.6" fill={p.url("b")} />
    <rect
      x="10.5"
      y="4.5"
      width="3"
      height="5"
      fill="#fef3c7"
      fillOpacity=".85"
    />
    <rect
      x="8.5"
      y="12"
      width="7"
      height="2"
      rx="1"
      fill="#78350f"
      fillOpacity=".35"
    />
  </>
);

// Keys are the catalog's category icons, plus "all" for the chip that clears the filter.
const ART: Record<string, (p: Paint) => React.ReactNode> = {
  all: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#7dd3fc" to="#0284c7" y1={3} y2={11} />
        <Grad id={p.id("b")} from="#c4b5fd" to="#7c3aed" y1={3} y2={11} />
        <Grad id={p.id("c")} from="#f9a8d4" to="#db2777" y1={13} y2={21} />
        <Grad id={p.id("d")} from="#fde68a" to="#f59e0b" y1={13} y2={21} />
      </defs>
      <rect x="3" y="3" width="8" height="8" rx="2.4" fill={p.url("a")} />
      <rect x="13" y="3" width="8" height="8" rx="2.4" fill={p.url("b")} />
      <rect x="3" y="13" width="8" height="8" rx="2.4" fill={p.url("c")} />
      <rect x="13" y="13" width="8" height="8" rx="2.4" fill={p.url("d")} />
    </>
  ),
  sparkles: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#c4b5fd" to="#a21caf" y1={4.5} y2={21.5} />
        <Grad id={p.id("b")} from="#fde68a" to="#f59e0b" y1={2} y2={9} />
      </defs>
      <path d={spark(10, 13, 8.5)} fill={p.url("a")} />
      <path d={spark(18.5, 5.5, 3.5)} fill={p.url("b")} />
      <circle cx="19" cy="16.5" r="1.4" fill="#f0abfc" />
    </>
  ),
  "chart-line": (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#67e8f9" to="#2563eb" y1={4} y2={21} />
      </defs>
      <rect x="3.5" y="13" width="4.5" height="8" rx="1.6" fill={p.url("a")} />
      <rect
        x="9.75"
        y="8.5"
        width="4.5"
        height="12.5"
        rx="1.6"
        fill={p.url("a")}
      />
      <rect x="16" y="4" width="4.5" height="17" rx="1.6" fill={p.url("a")} />
    </>
  ),
  workflow: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#fde047" to="#f97316" />
      </defs>
      <path
        d="M13.6 2 4.8 13.4h6.1L9.9 22l9.3-12.2h-6.3L13.6 2Z"
        fill={p.url("a")}
        stroke={p.url("a")}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </>
  ),
  "layout-template": (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#f9a8d4" to="#db2777" y1={4} y2={9} />
        <Grad id={p.id("b")} from="#ffffff" to="#cbd5e1" y1={8} y2={20} />
      </defs>
      <rect x="2.5" y="3.5" width="19" height="17" rx="3" fill={p.url("a")} />
      <path
        d="M2.5 8.5h19v9a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3v-9Z"
        fill={p.url("b")}
      />
      <circle cx="5.4" cy="6" r="1" fill="#fff" fillOpacity=".9" />
      <circle cx="8.2" cy="6" r="1" fill="#fff" fillOpacity=".9" />
      <rect x="5" y="10.8" width="6" height="7" rx="1.2" fill="#93c5fd" />
      <rect x="12.8" y="11" width="6.2" height="1.6" rx=".8" fill="#94a3b8" />
      <rect x="12.8" y="14" width="6.2" height="1.6" rx=".8" fill="#94a3b8" />
      <rect x="12.8" y="17" width="3.8" height="1.6" rx=".8" fill="#94a3b8" />
    </>
  ),
  "message-circle": (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#7dd3fc" to="#0284c7" y1={3} y2={16} />
        <Grad id={p.id("b")} from="#86efac" to="#16a34a" y1={9} y2={22} />
      </defs>
      <rect x="2" y="3" width="13" height="10" rx="5" fill={p.url("a")} />
      <path d="M4.6 11.5 3 16.2l5-3.2Z" fill={p.url("a")} />
      <rect x="9" y="9.5" width="13" height="10" rx="5" fill={p.url("b")} />
      <path d="M19.4 18 21 22.5l-5-3.2Z" fill={p.url("b")} />
      <circle cx="12.6" cy="14.5" r="1.1" fill="#fff" />
      <circle cx="15.5" cy="14.5" r="1.1" fill="#fff" />
      <circle cx="18.4" cy="14.5" r="1.1" fill="#fff" />
    </>
  ),
  database: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#a5b4fc" to="#4338ca" y1={6} y2={21.5} />
        <Grad id={p.id("b")} from="#e0e7ff" to="#a5b4fc" y1={3} y2={9} />
      </defs>
      <path
        d="M4 6v12c0 1.93 3.58 3.5 8 3.5s8-1.57 8-3.5V6Z"
        fill={p.url("a")}
      />
      <path
        d="M4 10.2c0 1.93 3.58 3.5 8 3.5s8-1.57 8-3.5M4 14.4c0 1.93 3.58 3.5 8 3.5s8-1.57 8-3.5"
        stroke="#fff"
        strokeOpacity=".5"
        {...line}
      />
      <ellipse cx="12" cy="6" rx="8" ry="3.2" fill={p.url("b")} />
    </>
  ),
  code: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#64748b" to="#1e293b" y1={4} y2={20} />
      </defs>
      <rect x="2" y="3.5" width="20" height="17" rx="3.5" fill={p.url("a")} />
      <circle cx="5.3" cy="6.8" r="1" fill="#f87171" />
      <circle cx="8.1" cy="6.8" r="1" fill="#fbbf24" />
      <circle cx="10.9" cy="6.8" r="1" fill="#4ade80" />
      <path
        d="m6.5 11.5 3 2.6-3 2.6"
        stroke="#4ade80"
        strokeWidth="1.8"
        {...line}
      />
      <path d="M11.5 16.7H17" stroke="#e2e8f0" strokeWidth="1.8" {...line} />
    </>
  ),
  mail: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#ffffff" to="#cbd5e1" y1={5} y2={19} />
        <Grad id={p.id("b")} from="#fca5a5" to="#dc2626" y1={5} y2={13.5} />
      </defs>
      <rect
        x="2.5"
        y="5"
        width="19"
        height="14"
        rx="3"
        fill={p.url("a")}
        stroke="#94a3b8"
        strokeOpacity=".5"
        strokeWidth=".75"
      />
      <path
        d="m3.5 17.5 6.4-5.3m10.6 5.3-6.4-5.3"
        stroke="#94a3b8"
        strokeOpacity=".7"
        {...line}
      />
      <path
        d="M3 6.6A3 3 0 0 1 5.5 5h13a3 3 0 0 1 2.5 1.6l-7.4 5.9a2.6 2.6 0 0 1-3.2 0Z"
        fill={p.url("b")}
      />
    </>
  ),
  wallet: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#6ee7b7" to="#047857" y1={7} y2={21} />
        <Grad id={p.id("b")} from="#fef08a" to="#eab308" y1={2} y2={10} />
      </defs>
      <circle cx="14.5" cy="6.5" r="4.2" fill={p.url("b")} />
      <circle
        cx="14.5"
        cy="6.5"
        r="2.4"
        stroke="#a16207"
        strokeOpacity=".55"
        {...line}
      />
      <rect x="2.5" y="8" width="19" height="13" rx="3" fill={p.url("a")} />
      <rect x="14.5" y="11.5" width="7" height="6" rx="2.2" fill="#065f46" />
      <circle cx="17.6" cy="14.5" r="1.2" fill="#fde047" />
    </>
  ),
  clapperboard: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#fda4af" to="#e11d48" y1={9} y2={21} />
      </defs>
      <rect x="3" y="9" width="18" height="12" rx="2.6" fill={p.url("a")} />
      <g transform="rotate(-11 3 9)">
        <rect x="3" y="4.6" width="18" height="4" rx="1.3" fill="#1e293b" />
        <path
          d="M7.2 4.6 5.6 8.6m6.1-4-1.6 4m6.1-4-1.6 4"
          stroke="#fff"
          strokeWidth="1.6"
        />
      </g>
      <path d="M10.5 12.3v5.4l4.6-2.7Z" fill="#fff" strokeLinejoin="round" />
    </>
  ),
  activity: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#64748b" to="#1e293b" y1={4} y2={22} />
      </defs>
      <circle cx="12" cy="13" r="9" fill={p.url("a")} />
      <path
        d="M6 15a6 6 0 0 1 3-5.2"
        stroke="#4ade80"
        strokeWidth="2.4"
        {...line}
      />
      <path
        d="M9 9.8a6 6 0 0 1 6 0"
        stroke="#fbbf24"
        strokeWidth="2.4"
        {...line}
      />
      <path
        d="M15 9.8a6 6 0 0 1 3 5.2"
        stroke="#f87171"
        strokeWidth="2.4"
        {...line}
      />
      <path d="m12 15 3.2-3.8" stroke="#fff" strokeWidth="1.8" {...line} />
      <circle cx="12" cy="15" r="1.7" fill="#fff" />
    </>
  ),
  network: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#7dd3fc" to="#1d4ed8" y1={2.5} y2={21.5} />
        <Grad id={p.id("b")} from="#bbf7d0" to="#16a34a" y1={4} y2={20} />
      </defs>
      <circle cx="12" cy="12" r="9.5" fill={p.url("a")} />
      <path
        d="M6.6 6.2c1.9-.9 4-.4 4.4 1.2.3 1.3-1.1 1.9-.7 3.1.5 1.3 2.1 1.5 2 3-.1 1.5-1.7 2.2-2.5 3.4-1.1-1.5-.8-3.2-1.8-4.4-1-1.1-3-1.4-3.9-2.6.4-1.5 1.3-2.8 2.5-3.7Z"
        fill={p.url("b")}
      />
      <path
        d="M14.6 4.9c2 .5 3.7 1.9 4.6 3.7-1 .3-2 .1-2.7.8-.8.8-.3 2.1-1.1 2.8-.9.7-2.2-.1-2.8-1-.6-1 0-2.3-.6-3.3-.4-.8-1.4-1-1.6-1.9 1.4-.6 2.8-.8 4.2-.4Z"
        fill={p.url("b")}
      />
      <path
        d="M15.8 15.6c1-.5 2.4-.3 3 .6-.6 1.4-1.6 2.6-2.9 3.4-.6-.9-1-2-.7-3 .1-.4.3-.8.6-1Z"
        fill={p.url("b")}
      />
      <ellipse
        cx="8.5"
        cy="6.8"
        rx="3.2"
        ry="1.6"
        fill="#fff"
        fillOpacity=".3"
        transform="rotate(-30 8.5 6.8)"
      />
    </>
  ),
  package: box,
  "list-todo": (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#fcd34d" to="#d97706" y1={3} y2={22} />
        <Grad id={p.id("b")} from="#ffffff" to="#e2e8f0" y1={6} y2={20} />
      </defs>
      <rect x="4" y="3.5" width="16" height="18.5" rx="3" fill={p.url("a")} />
      <rect x="6.5" y="6.5" width="11" height="13" rx="1.5" fill={p.url("b")} />
      <rect x="8.5" y="2" width="7" height="3.6" rx="1.4" fill="#475569" />
      <path
        d="m8.4 10.2 1.3 1.3 2.3-2.5m-3.6 5.6 1.3 1.3 2.3-2.5"
        stroke="#22c55e"
        strokeWidth="1.5"
        {...line}
      />
      <rect x="13" y="9.6" width="3" height="1.4" rx=".7" fill="#94a3b8" />
      <rect x="13" y="14" width="3" height="1.4" rx=".7" fill="#94a3b8" />
    </>
  ),
  shield: (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#5eead4" to="#0f766e" y1={2.5} y2={21.5} />
      </defs>
      <path
        d="M12 2.5 4.5 5.4v5.9c0 4.6 3.2 8.6 7.5 10.2 4.3-1.6 7.5-5.6 7.5-10.2V5.4L12 2.5Z"
        fill={p.url("a")}
      />
      <path
        d="M12 2.5 4.5 5.4v5.9c0 4.6 3.2 8.6 7.5 10.2Z"
        fill="#fff"
        fillOpacity=".15"
      />
      <path
        d="m8.6 12.1 2.4 2.4 4.5-4.7"
        stroke="#fff"
        strokeWidth="2"
        {...line}
      />
    </>
  ),
  "hard-drive": (p) => (
    <>
      <defs>
        <Grad id={p.id("a")} from="#38bdf8" to="#0369a1" y1={4} y2={20} />
        <Grad id={p.id("b")} from="#bae6fd" to="#0ea5e9" y1={8.5} y2={20} />
      </defs>
      <path
        d="M2.5 6.5A2.5 2.5 0 0 1 5 4h4.2l2.1 2.2H19a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5H5a2.5 2.5 0 0 1-2.5-2.5Z"
        fill={p.url("a")}
      />
      <rect x="5.5" y="6" width="13" height="6" rx="1" fill="#fff" />
      <path
        d="M2.5 11a2.2 2.2 0 0 1 2.2-2.2h14.6a2.2 2.2 0 0 1 2.2 2.2v6.7a2.5 2.5 0 0 1-2.5 2.5H5a2.5 2.5 0 0 1-2.5-2.5Z"
        fill={p.url("b")}
      />
    </>
  ),
};

/** A category's icon in colour; an icon the catalog adds later falls back to the box. */
export function CategoryIcon({
  icon,
  className,
}: {
  icon: string;
  className?: string;
}) {
  const uid = React.useId();
  const paint: Paint = {
    id: (key) => `${uid}${key}`,
    url: (key) => `url(#${uid}${key})`,
  };
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className}>
      {(ART[icon] ?? box)(paint)}
    </svg>
  );
}
