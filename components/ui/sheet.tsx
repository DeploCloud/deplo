"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import { AnimatePresence, motion, type MotionProps } from "motion/react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useNestedLayerDismissGuard } from "@/components/ui/use-nested-layer-dismiss-guard";
import { overlayAutoFocus } from "@/components/ui/overlay-autofocus";
import { DialogOverlay } from "@/components/ui/dialog";
import { DiscardPrompt, SheetHandle } from "@/components/ui/sheet-chrome";
import { useSheetDrag } from "@/components/ui/use-sheet-drag";
import { useOverlayStack } from "@/components/ui/overlay-stack";
import {
  OverlayRoot,
  playExit,
  useOverlayExit,
  useOverlayOpen,
} from "@/components/ui/overlay-exit";
import { FADE, RISE, RISE_SCRIM } from "@/components/motion/presets";
import { usePhone } from "@/components/motion/use-phone";

const Sheet = OverlayRoot;
const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;
const SheetPortal = SheetPrimitive.Portal;

const SLIDE = { duration: 0.3, ease: "easeInOut" } as const;
const slideFrom = (from: Record<string, string>): MotionProps => ({
  initial: from,
  animate: { x: 0, y: 0 },
  exit: from,
  transition: SLIDE,
});
const SLIDES = {
  top: slideFrom({ y: "-100%" }),
  bottom: slideFrom({ y: "100%" }),
  left: slideFrom({ x: "-100%" }),
  right: slideFrom({ x: "100%" }),
};

const sheetVariants = cva(
  [
    "fixed z-50 gap-4 bg-sidebar p-0 shadow-lg",
    "max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:h-auto max-md:w-full max-md:max-w-none max-md:rounded-t-3xl max-md:border-x-0 max-md:border-t max-md:border-b-0 max-md:bg-card max-md:pt-[30px] max-md:pb-[env(safe-area-inset-bottom)] max-md:shadow-[0_-12px_40px_rgb(0_0_0/0.55)]",
  ],
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 border-b",
        bottom: "inset-x-0 bottom-0 border-t",
        left: "inset-y-0 left-0 h-full w-72 overflow-y-auto border-r",
        right: "inset-y-0 right-0 h-full w-72 overflow-y-auto border-l",
      },
    },
    defaultVariants: { side: "left" },
  },
);

interface SheetContentProps
  extends
    React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {}

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(
  (
    {
      side = "left",
      className,
      children,
      onInteractOutside,
      onOpenAutoFocus,
      onCloseAutoFocus,
      ...props
    },
    ref,
  ) => {
    const t = useTranslations("common");
    const nestedLayerJustDismissed = useNestedLayerDismissGuard();
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const overlayRef = React.useRef<HTMLDivElement | null>(null);
    const open = useOverlayOpen();
    const { covered, nested, returnFocus } = useOverlayStack(open);
    const phone = usePhone();
    const motionProps = phone ? RISE : SLIDES[side ?? "left"];
    const shown = useOverlayExit(children, [
      [contentRef, playExit(motionProps)],
      [overlayRef, playExit(phone ? RISE_SCRIM : FADE)],
    ]);
    const sheet = useSheetDrag();
    const sheetRef = sheet.ref;
    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        contentRef.current = node;
        sheetRef(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref, sheetRef],
    );
    return (
      <AnimatePresence>
        {open && (
          <SheetPortal forceMount>
            <DialogOverlay ref={overlayRef} nested={nested} />
            <SheetPrimitive.Content
              forceMount
              asChild
              ref={setRefs}
              {...sheet.handlers}
              onInteractOutside={(event) => {
                if (nestedLayerJustDismissed()) {
                  event.preventDefault();
                  return;
                }
                onInteractOutside?.(event);
                if (!event.defaultPrevented) sheet.guardOutside(event);
              }}
              onOpenAutoFocus={(event) => {
                onOpenAutoFocus?.(event);
                overlayAutoFocus(event, contentRef.current);
              }}
              onCloseAutoFocus={(event) => {
                onCloseAutoFocus?.(event);
                returnFocus(event);
              }}
              {...props}
            >
              <motion.div
                data-slot="sheet"
                className={cn(sheetVariants({ side }), className)}
                style={{ translateY: sheet.offset }}
                {...motionProps}
                animate={covered ? motionProps.exit : motionProps.animate}
              >
                <SheetHandle />
                <SheetPrimitive.Close className="absolute top-4 right-4 cursor-pointer rounded-md opacity-70 transition-opacity hover:opacity-100 focus:outline-none max-md:sr-only">
                  <X className="size-5" />
                  <span className="sr-only">{t("close")}</span>
                </SheetPrimitive.Close>
                {shown}
                {sheet.confirmDiscard && (
                  <DiscardPrompt
                    onKeep={sheet.keepEditing}
                    onDiscard={sheet.discard}
                  />
                )}
              </motion.div>
            </SheetPrimitive.Content>
          </SheetPortal>
        )}
      </AnimatePresence>
    );
  },
);
SheetContent.displayName = SheetPrimitive.Content.displayName;

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn(
      "text-base font-semibold text-foreground lg:text-lg",
      className,
    )}
    {...props}
  />
));
SheetTitle.displayName = SheetPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn(
      "text-sm text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground",
      className,
    )}
    {...props}
  />
));
SheetDescription.displayName = SheetPrimitive.Description.displayName;

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetDescription,
};
