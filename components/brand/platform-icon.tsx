"use client";

import { Layers } from "lucide-react";

import { DeploMark } from "@/components/logo";
import { useBrand } from "./brand-provider";

/** The Platform entry: Deplo's mark, or a neutral icon once the instance has a brand of its own. */
export function PlatformIcon({ className }: { className?: string }) {
  const { whiteLabeled, logoLight, logoDark, icon } = useBrand();
  const Icon =
    whiteLabeled || logoLight || logoDark || icon ? Layers : DeploMark;
  return <Icon className={className} />;
}
