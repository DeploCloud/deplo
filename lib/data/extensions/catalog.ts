import "server-only";

export interface ExtensionUsage {
  // What uses it right now, e.g. "2 apps"; null when nothing does.
  usage: string | null;
  // Why it cannot be turned off right now.
  lockedOn: string | null;
}

export interface ExtensionDef {
  key: string;
  label: string;
  description: string;
  // What stops working when it goes off while in use.
  offConsequence: string;
  usage?: () => Promise<ExtensionUsage>;
}

// Every experimental feature an instance admin can switch on; empty while none is in testing.
export const EXTENSIONS: readonly ExtensionDef[] = [];
