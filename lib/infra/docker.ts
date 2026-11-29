import "server-only";

const DOCKER_LEVEL_STDERR =
  /(?:OCI runtime|unable to start container process|executable file not found in \$PATH|Error response from daemon|No such container|is not running|is paused|Cannot connect to the Docker daemon|cannot exec in a stopped|container .* is (?:not running|paused|restarting)|chdir to cwd .* set in config\.json failed)/m;

export function isDockerLevelStderr(stderr: string): boolean {
  return DOCKER_LEVEL_STDERR.test(stderr ?? "");
}
