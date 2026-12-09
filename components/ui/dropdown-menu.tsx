"use client";

import * as React from "react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight, Circle } from "lucide-react";
import { AnimatePresence, motion, type MotionProps } from "motion/react";
import { cn } from "@/lib/utils";
import { SheetHandle } from "@/components/ui/sheet-chrome";
import {
  MENU_CLOSING,
  MENU_ITEM,
  MENU_SURFACE,
} from "@/components/ui/menu-styles";
import {
  blockPressOutside,
  swallowGhostClick,
  useSheetDrag,
} from "@/components/ui/use-sheet-drag";
import { presenceRoot } from "@/components/motion/presence-root";
import { EASE_SHEET, POP } from "@/components/motion/presets";
import { usePhone } from "@/components/motion/use-phone";

// Below md a menu is an action sheet; globals.css pins its popper wrapper to the bottom.
const ACTION_SHEET =
  "max-md:max-h-[80dvh] max-md:w-full max-md:min-w-0 max-md:overflow-y-auto max-md:rounded-t-3xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:bg-card max-md:px-3 max-md:pt-[30px] max-md:pb-[calc(env(safe-area-inset-bottom)+16px)] max-md:shadow-[0_0_0_100vmax_rgb(0_0_0/0.6)]";

// Its backdrop is a painted shadow, so the shadow fades with the rise.
const SCRIM_OFF = "0 0 0 100vmax rgb(0 0 0 / 0)";
const ACTION_RISE: MotionProps = {
  initial: { y: "100%", boxShadow: SCRIM_OFF },
  animate: {
    y: 0,
    boxShadow: "0 0 0 100vmax rgb(0 0 0 / 0.6)",
    transition: { duration: 0.38, ease: EASE_SHEET },
  },
  exit: {
    y: "100%",
    boxShadow: SCRIM_OFF,
    transition: { duration: 0.24, ease: EASE_SHEET },
  },
};

const { Root: DropdownMenu, useOpen: useMenuOpen } = presenceRoot(
  DropdownMenuPrimitive.Root,
);
const { Root: DropdownMenuSub, useOpen: useSubOpen } = presenceRoot(
  DropdownMenuPrimitive.Sub,
);
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
const DropdownMenuGroup = DropdownMenuPrimitive.Group;
const DropdownMenuPortal = DropdownMenuPrimitive.Portal;
const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

const DropdownMenuSubTrigger = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.SubTrigger>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubTrigger> & {
    inset?: boolean;
  }
>(({ className, inset, children, ...props }, ref) => (
  <DropdownMenuPrimitive.SubTrigger
    ref={ref}
    className={cn(
      MENU_ITEM,
      "data-[state=open]:bg-accent max-md:min-h-12 max-md:gap-3 max-md:rounded-lg max-md:text-[15px] max-md:[&_svg]:size-5",
      inset && "pl-8",
      className,
    )}
    {...props}
  >
    {children}
    <ChevronRight className="ml-auto size-4" />
  </DropdownMenuPrimitive.SubTrigger>
));
DropdownMenuSubTrigger.displayName =
  DropdownMenuPrimitive.SubTrigger.displayName;

const DropdownMenuSubContent = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.SubContent>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubContent>
>(({ className, children, ...props }, ref) => {
  const open = useSubOpen();
  const phone = usePhone();
  return (
    <AnimatePresence>
      {open && (
        <DropdownMenuPrimitive.Portal forceMount>
          <DropdownMenuPrimitive.SubContent
            forceMount
            asChild
            ref={ref}
            {...props}
          >
            <motion.div
              data-slot="dropdown-menu-content"
              className={cn(
                "z-50 min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden",
                MENU_CLOSING,
                MENU_SURFACE,
                ACTION_SHEET,
                className,
              )}
              {...(phone ? ACTION_RISE : POP)}
            >
              <SheetHandle />
              {children}
            </motion.div>
          </DropdownMenuPrimitive.SubContent>
        </DropdownMenuPrimitive.Portal>
      )}
    </AnimatePresence>
  );
});
DropdownMenuSubContent.displayName =
  DropdownMenuPrimitive.SubContent.displayName;

const DropdownMenuContent = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>
>(
  (
    {
      className,
      sideOffset = 4,
      children,
      onPointerDownOutside,
      onCloseAutoFocus,
      ...props
    },
    ref,
  ) => {
    const open = useMenuOpen();
    const phone = usePhone();
    const sheet = useSheetDrag();
    const sheetRef = sheet.ref;
    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        sheetRef(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref, sheetRef],
    );
    return (
      <AnimatePresence>
        {open && (
          <DropdownMenuPrimitive.Portal forceMount>
            <DropdownMenuPrimitive.Content
              forceMount
              asChild
              ref={setRefs}
              sideOffset={sideOffset}
              {...sheet.handlers}
              onPointerDownOutside={(event) => {
                onPointerDownOutside?.(event);
                if (!event.defaultPrevented) swallowGhostClick();
              }}
              onCloseAutoFocus={(event) => {
                onCloseAutoFocus?.(event);
                // A field the chosen item opened (an inline rename) keeps its focus.
                if (document.activeElement?.matches("input, textarea"))
                  event.preventDefault();
              }}
              {...props}
            >
              <motion.div
                data-slot="dropdown-menu-content"
                className={cn(
                  "z-50 min-w-[10rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden",
                  MENU_CLOSING,
                  MENU_SURFACE,
                  ACTION_SHEET,
                  className,
                )}
                style={{ translateY: sheet.offset }}
                {...(phone ? ACTION_RISE : POP)}
              >
                <PressOutsideGuard />
                <SheetHandle />
                {children}
              </motion.div>
            </DropdownMenuPrimitive.Content>
          </DropdownMenuPrimitive.Portal>
        )}
      </AnimatePresence>
    );
  },
);
DropdownMenuContent.displayName = DropdownMenuPrimitive.Content.displayName;

// Mounted only while a menu is open, so nothing else ever pays for the listener.
function PressOutsideGuard() {
  React.useEffect(() => {
    window.addEventListener("pointerdown", blockPressOutside, true);
    return () =>
      window.removeEventListener("pointerdown", blockPressOutside, true);
  }, []);
  return null;
}

const DropdownMenuItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & {
    inset?: boolean;
    variant?: "default" | "destructive";
  }
>(({ className, inset, variant = "default", ...props }, ref) => (
  <DropdownMenuPrimitive.Item
    ref={ref}
    className={cn(
      MENU_ITEM,
      "transition-colors max-md:min-h-12 max-md:gap-3 max-md:rounded-lg max-md:text-[15px] [&_svg]:size-4 [&_svg]:shrink-0 max-md:[&_svg]:size-5",
      inset && "pl-8",
      variant === "destructive" &&
        "text-destructive focus:bg-destructive-wash-strong focus:text-destructive",
      className,
    )}
    {...props}
  />
));
DropdownMenuItem.displayName = DropdownMenuPrimitive.Item.displayName;

const DropdownMenuCheckboxItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.CheckboxItem>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.CheckboxItem>
>(({ className, children, checked, ...props }, ref) => (
  <DropdownMenuPrimitive.CheckboxItem
    ref={ref}
    className={cn(
      MENU_ITEM,
      "pl-8 max-md:min-h-12 max-md:text-[15px]",
      className,
    )}
    checked={checked}
    {...props}
  >
    <span className="absolute left-2.5 flex size-3.5 items-center justify-center">
      <DropdownMenuPrimitive.ItemIndicator>
        <Check className="size-4" />
      </DropdownMenuPrimitive.ItemIndicator>
    </span>
    {children}
  </DropdownMenuPrimitive.CheckboxItem>
));
DropdownMenuCheckboxItem.displayName =
  DropdownMenuPrimitive.CheckboxItem.displayName;

const DropdownMenuRadioItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.RadioItem>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.RadioItem>
>(({ className, children, ...props }, ref) => (
  <DropdownMenuPrimitive.RadioItem
    ref={ref}
    className={cn(
      MENU_ITEM,
      "pl-8 max-md:min-h-12 max-md:text-[15px]",
      className,
    )}
    {...props}
  >
    <span className="absolute left-2.5 flex size-3.5 items-center justify-center">
      <DropdownMenuPrimitive.ItemIndicator>
        <Circle className="size-2 fill-current" />
      </DropdownMenuPrimitive.ItemIndicator>
    </span>
    {children}
  </DropdownMenuPrimitive.RadioItem>
));
DropdownMenuRadioItem.displayName = DropdownMenuPrimitive.RadioItem.displayName;

const DropdownMenuLabel = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label> & {
    inset?: boolean;
  }
>(({ className, inset, ...props }, ref) => (
  <DropdownMenuPrimitive.Label
    ref={ref}
    className={cn(
      "px-2.5 py-1.5 text-xs font-medium text-muted-foreground max-md:text-[13px]",
      inset && "pl-8",
      className,
    )}
    {...props}
  />
));
DropdownMenuLabel.displayName = DropdownMenuPrimitive.Label.displayName;

const DropdownMenuSeparator = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <DropdownMenuPrimitive.Separator
    ref={ref}
    className={cn("-mx-1 my-1 h-px bg-border", className)}
    {...props}
  />
));
DropdownMenuSeparator.displayName = DropdownMenuPrimitive.Separator.displayName;

const DropdownMenuShortcut = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) => (
  <span
    className={cn("ml-auto text-xs tracking-widest opacity-60", className)}
    {...props}
  />
);
DropdownMenuShortcut.displayName = "DropdownMenuShortcut";

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
};
