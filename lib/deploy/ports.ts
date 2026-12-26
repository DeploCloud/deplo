export interface PortBearingApp {
  build: { port: number };
}

export function portFor(project: PortBearingApp): number {
  return project.build.port;
}
