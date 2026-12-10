"use client";

import * as React from "react";

import { PRODUCT, type PublicBrand } from "@/lib/branding/current";
import { useInPreview } from "@/lib/nav";

export const DEFAULT_PUBLIC_BRAND: PublicBrand = {
  name: PRODUCT,
  logoLight: null,
  logoDark: null,
  icon: null,
  supportUrl: null,
  privacyUrl: null,
  termsUrl: null,
  showPoweredBy: false,
  docsLinks: true,
  whiteLabeled: false,
};

const BrandContext = React.createContext<PublicBrand>(DEFAULT_PUBLIC_BRAND);

// The error page renders outside every provider: it reads the last name a page was given.
let lastName = PRODUCT;
export const lastBrandName = () => lastName;

export function BrandProvider({
  brand,
  children,
}: {
  brand: PublicBrand;
  children?: React.ReactNode;
}) {
  const preview = useInPreview();
  React.useEffect(() => {
    if (!preview) lastName = brand.name;
  }, [brand.name, preview]);
  return <BrandContext value={brand}>{children}</BrandContext>;
}

export function useBrand(): PublicBrand {
  return React.useContext(BrandContext);
}
