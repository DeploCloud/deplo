// Frosted on desktop, opaque below md. The blur sits on the menu itself: on a ::before it vanishes
// while the menu fades. A submenu is portaled, or the blurred parent would clip it.
export const MENU_SURFACE =
  "glass rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg md:bg-popover/70 md:backdrop-blur-2xl md:backdrop-saturate-150";

// A closing menu ignores the pointer: an item it still shows would take focus back from a field
// the chosen item opened, such as an inline rename.
export const MENU_CLOSING = "data-[state=closed]:pointer-events-none";

export const MENU_ITEM =
  "relative flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none select-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50";
