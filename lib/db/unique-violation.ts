export function isUniqueViolation(err: unknown, constraint: string): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const o = e as { code?: string; constraint?: string; message?: string };
    if (o.code === "23505") {
      return (
        o.constraint === constraint ||
        (o.message?.includes(constraint) ?? false)
      );
    }
  }
  return false;
}
