export interface XY {
  x: number;
  y: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function linePath(seg: readonly XY[]): string {
  return seg
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join("");
}

export function areaPath(seg: readonly XY[], baseY: number): string {
  const first = seg[0];
  const last = seg[seg.length - 1];
  return (
    `M${first.x.toFixed(2)},${baseY.toFixed(2)}` +
    seg.map((p) => `L${p.x.toFixed(2)},${p.y.toFixed(2)}`).join("") +
    `L${last.x.toFixed(2)},${baseY.toFixed(2)}Z`
  );
}

export function downsample<T>(pts: readonly T[], n: number): T[] {
  if (n <= 0) return [];
  if (pts.length <= n) return [...pts];
  const stride = (pts.length - 1) / (n - 1);
  const out: T[] = [];
  for (let i = 0; i < n - 1; i++) out.push(pts[Math.round(i * stride)]);
  out.push(pts[pts.length - 1]);
  return out;
}
