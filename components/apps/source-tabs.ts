import { GitBranch, Container, Upload, Boxes } from "lucide-react";
import type * as React from "react";

import { GitHubIcon } from "@/components/shared/brand-icons";
import type { LogoAccent } from "@/lib/templates/logo-color";
import type { DeploySource } from "@/lib/types/app";

export interface SourceTab {
  id: DeploySource;
  // Its copy lives in newApp.sources.
  key: "github" | "git" | "dockerImage" | "compose" | "upload";
  icon: React.ComponentType<{ className?: string }>;
  brand: { bg: string; fg: string };
  veil: LogoAccent;
}

export const SOURCE_TABS: SourceTab[] = [
  {
    id: "github",
    key: "github",
    icon: GitHubIcon,
    brand: { bg: "#181717", fg: "#FFFFFF" },
    veil: { tone: "dark" },
  },
  {
    id: "git",
    key: "git",
    icon: GitBranch,
    brand: { bg: "#F05032", fg: "#FFFFFF" },
    veil: { hue: 33 },
  },
  {
    id: "docker-image",
    key: "dockerImage",
    icon: Container,
    brand: { bg: "#2496ED", fg: "#FFFFFF" },
    veil: { hue: 248 },
  },
  {
    id: "compose",
    key: "compose",
    icon: Boxes,
    brand: { bg: "#50E3C2", fg: "#0A0A0A" },
    veil: { hue: 175 },
  },
  {
    id: "upload",
    key: "upload",
    icon: Upload,
    brand: { bg: "#8B5CF6", fg: "#FFFFFF" },
    veil: { hue: 293 },
  },
];
