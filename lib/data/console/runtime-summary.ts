export interface RuntimeContainer {
  name: string;
  service: string;
  state: string;
  health: string;
  restartCount: number;
  startedAtUnix: number;
  running: boolean;
  exposed: boolean;
}

export interface AppRuntime {
  total: number;
  running: number;
  restarting: number;
  unhealthy: number;
  missing: string[];
  containers: RuntimeContainer[];
  unreachable: boolean;
}

export function summarizeRuntime(
  containers: RuntimeContainer[],
  missing: string[],
): AppRuntime {
  return {
    total: containers.length,
    running: containers.filter((c) => c.running).length,
    restarting: containers.filter((c) => c.state === "restarting").length,
    unhealthy: containers.filter((c) => c.running && c.health === "unhealthy")
      .length,
    missing,
    containers,
    unreachable: false,
  };
}

export function unknownRuntime(): AppRuntime {
  return { ...summarizeRuntime([], []), unreachable: true };
}
