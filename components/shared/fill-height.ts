/** Room under a box that still counts as its own frame's padding, not as more page. */
const FRAME = 48;

/** The height that takes a box to the foot of the screen, or 0 when the page goes on below it. */
export function fillHeight(m: {
  screen: number;
  /** The box's top from the top of the page. */
  top: number;
  /** What the page still holds under the box. */
  below: number;
  /** The page's own padding at the foot. */
  foot: number;
}): number {
  if (m.below > FRAME) return 0;
  return Math.max(0, Math.floor(m.screen - m.top - m.below - m.foot));
}
