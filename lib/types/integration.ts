import type { ID } from "./identity";

export type RegistryType = "ghcr" | "dockerhub" | "gitlab" | "generic";

export interface Registry {
  id: ID;
  teamId: ID;
  name: string;
  type: RegistryType;
  registryUrl: string;
  username: string;
  passwordEnc: string;
  createdAt: string;
}
