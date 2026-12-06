import { GitBranch, Container, Upload, Boxes } from "lucide-react";
import type * as React from "react";

import { GitHubIcon } from "@/components/shared/brand-icons";
import type { LogoAccent } from "@/lib/templates/logo-color";
import type { DeploySource } from "@/lib/types/app";

export interface SourceTab {
  id: DeploySource;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  blurb: string;
  veil: LogoAccent;
}

export const SOURCE_TABS: SourceTab[] = [
  {
    id: "github",
    label: "GitHub",
    icon: GitHubIcon,
    blurb: "Deploy a repository on every push.",
    veil: { tone: "dark" },
  },
  {
    id: "git",
    label: "Git",
    icon: GitBranch,
    blurb: "GitLab, Bitbucket, Gitea or any git server.",
    veil: { hue: 33 },
  },
  {
    id: "docker-image",
    label: "Docker Image",
    icon: Container,
    blurb: "Run an image that is already built.",
    veil: { hue: 248 },
  },
  {
    id: "compose",
    label: "Compose",
    icon: Boxes,
    blurb: "Bring up a docker-compose stack as written.",
    veil: { hue: 175 },
  },
  {
    id: "upload",
    label: "Upload",
    icon: Upload,
    blurb: "Send a zip or tarball of your code.",
    veil: { hue: 293 },
  },
];

export function sourceLabelFor(source: DeploySource): string {
  return SOURCE_TABS.find((t) => t.id === source)?.label ?? source;
}
