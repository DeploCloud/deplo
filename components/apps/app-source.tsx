import * as React from "react";
import { GitBranch, Layers, Container, Package } from "lucide-react";
import { GitHubIcon } from "@/components/shared/brand-icons";
import { usesPastedCompose } from "@/lib/utils";
import type { GitRepo } from "@/lib/types/build";

export type AppSourceLike = {
  source: string;
  compose: string | null;
  repo: GitRepo | null;
  dockerImage: string | null;
};

export interface AppSourceDescriptor {
  Icon: React.ComponentType<{ className?: string }>;
  label: string;
  isGit: boolean;
}

// newApp.appSource, from useTranslations or getTranslations.
type SourceWords = (
  key: "compose" | "dockerImage" | "upload" | "container",
) => string;

export function describeAppSource(
  project: AppSourceLike,
  t: SourceWords,
): AppSourceDescriptor {
  // A repo that deploys its own compose file is still described by its repo.
  if (usesPastedCompose(project)) {
    return { Icon: Layers, label: t("compose"), isGit: false };
  }
  if (project.repo) {
    const Icon = project.source === "github" ? GitHubIcon : GitBranch;
    return {
      Icon,
      label: project.repo.repo || project.repo.url,
      isGit: true,
    };
  }
  if (project.source === "docker-image") {
    return {
      Icon: Container,
      label: project.dockerImage || t("dockerImage"),
      isGit: false,
    };
  }
  if (project.source === "upload") {
    return { Icon: Package, label: t("upload"), isGit: false };
  }
  return { Icon: Container, label: t("container"), isGit: false };
}
