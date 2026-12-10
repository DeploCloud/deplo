// The product's own name: Updates, Version, About and the usage statistics card always say it (ADR-0056).
export const PRODUCT = "Deplo";

export interface BrandState {
  name: string;
  poweredBy: boolean;
  docsLinks: boolean;
  // Any image uploaded: with one, "Powered by" has something to stand beside.
  hasImage: boolean;
}

/** What every page may know, signed in or not: the login shows it before a session exists. */
export interface PublicBrand {
  name: string;
  logoLight: string | null;
  logoDark: string | null;
  icon: string | null;
  supportUrl: string | null;
  privacyUrl: string | null;
  termsUrl: string | null;
  showPoweredBy: boolean;
  docsLinks: boolean;
  whiteLabeled: boolean;
}

export const DEFAULT_BRAND: BrandState = {
  name: PRODUCT,
  poweredBy: true,
  docsLinks: true,
  hasImage: false,
};

// Read synchronously by every message and error: loaded at boot, set again on every save.
const KEY = Symbol.for("deplo.brand.current");
const g = globalThis as unknown as {
  [KEY]?: { brand: BrandState; at: number };
};

export function currentBrand(): BrandState {
  return g[KEY]?.brand ?? DEFAULT_BRAND;
}

export function brandName(): string {
  return currentBrand().name;
}

export function setCurrentBrand(brand: BrandState, at = Date.now()): void {
  g[KEY] = { brand, at };
}

/** When the brand was last read from the database, 0 if never. */
export function brandReadAt(): number {
  return g[KEY]?.at ?? 0;
}

export function __resetBrandForTest(): void {
  delete g[KEY];
}

/** The instance shows a name of its own, or has turned "Powered by Deplo" off. */
export function whiteLabeled(brand: BrandState = currentBrand()): boolean {
  return brand.name !== PRODUCT || !brand.poweredBy;
}

/** "Powered by Deplo" shows beside a brand of the instance's own, while the switch is on. */
export function showsPoweredBy(brand: BrandState = currentBrand()): boolean {
  return brand.poweredBy && (brand.name !== PRODUCT || brand.hasImage);
}
