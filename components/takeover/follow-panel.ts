const DEAD_MS = 90_000;
const STEADY_ANSWERS = 3;

// The host moves the ports, removes the old platform, then restarts Docker: the new address answers, goes away and
// comes back. Leaving on its first answer lands on a "Bad Gateway".
export function panelFollower(deadSince: number) {
  let answered = 0;
  let restarted = false;
  return (answers: boolean, now: number): boolean => {
    if (!answers && answered > 0) restarted = true;
    answered = answers ? answered + 1 : 0;
    return (
      answers &&
      ((restarted && answered >= STEADY_ANSWERS) || now - deadSince > DEAD_MS)
    );
  };
}
