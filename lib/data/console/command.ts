import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { isDockerLevelStderr } from "../../infra/docker";

export interface CommandAnswer {
  output: string;
  detach?: boolean;
}

/** Answers what the shell itself would (exit, clear), then the command's own output. `exec` may refuse with a sentence. */
export async function answerCommand(
  rawCommand: string,
  exec: (
    command: string,
  ) => Promise<string | { stdout: string; stderr: string; code: number }>,
): Promise<CommandAnswer> {
  const command = rawCommand.trim();
  if (!command) return { output: "" };
  if (command === "exit" || command === "logout")
    return { output: "session closed", detach: true };
  if (command === "clear") return { output: "\f" };

  try {
    const res = await exec(command);
    if (typeof res === "string") return { output: res };

    if (isDockerLevelStderr(res.stderr)) {
      const reason =
        res.stderr.trim() || `docker exec failed (exit ${res.code})`;
      return { output: `! ${reason}` };
    }
    const body = [res.stdout, res.stderr]
      .filter(Boolean)
      .join("\n")
      .replace(/\n+$/, "");
    if (res.code !== 0) {
      const hint = `[exit ${res.code}]`;
      return { output: body ? `${body}\n${hint}` : hint };
    }
    return { output: body };
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return { output: `! Server unreachable: ${e.message}` };
    return {
      output: `! ${e instanceof Error ? e.message : "command failed"}`,
    };
  }
}
