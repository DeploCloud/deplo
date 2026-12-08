import { GitBranch, Container, Upload, Boxes } from "lucide-react";
import type * as React from "react";

import { GitHubIcon } from "@/components/shared/brand-icons";
import type { LogoAccent } from "@/lib/templates/logo-color";
import type { DeploySource } from "@/lib/types/app";

export interface SourceTab {
  id: DeploySource;
  // Its copy in newApp.sources; `label` stays for the settings card until it reads them too.
  key: "github" | "git" | "dockerImage" | "compose" | "upload";
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  brand: { bg: string; fg: string };
  veil: LogoAccent;
}

export const SOURCE_TABS: SourceTab[] = [
  {
    id: "github",
    key: "github",
    label: "GitHub",
    icon: GitHubIcon,
    brand: { bg: "#181717", fg: "#FFFFFF" },
    veil: { tone: "dark" },
  },
  {
    id: "git",
    key: "git",
    label: "Git",
    icon: GitBranch,
    brand: { bg: "#F05032", fg: "#FFFFFF" },
    veil: { hue: 33 },
  },
  {
    id: "docker-image",
    key: "dockerImage",
    label: "Docker Image",
    icon: Container,
    brand: { bg: "#2496ED", fg: "#FFFFFF" },
    veil: { hue: 248 },
  },
  {
    id: "compose",
    key: "compose",
    label: "Compose",
    icon: Boxes,
    brand: { bg: "#50E3C2", fg: "#0A0A0A" },
    veil: { hue: 175 },
  },
  {
    id: "upload",
    key: "upload",
    label: "Upload",
    icon: Upload,
    brand: { bg: "#8B5CF6", fg: "#FFFFFF" },
    veil: { hue: 293 },
  },
];
