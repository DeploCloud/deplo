import type {
  NetworkLogMatch,
  NetworkLogRow,
} from "@/lib/data/network-logs/search";

export type LogField = keyof NetworkLogRow;

// Visitors choose hosts and paths: a leading = + - @ would run as a formula, also after a separator some spreadsheets split on.
const FORMULA = /(^|[;,\t\r\n])(["\s]*[=+\-@＝＋－＠])/g;

const cell = (value: unknown) =>
  `"${String(value ?? "")
    .replace(FORMULA, "$1'$2")
    .replaceAll('"', '""')}"`;

/** Every row with who it belongs to; `head` says on top what was searched and what the results leave out. */
export function networkLogsCsv(
  fields: LogField[],
  matches: NetworkLogMatch[],
  head: string[],
  /** Added when a value had to be changed, so nobody takes the apostrophe for the traffic's. */
  guard: string,
): string {
  const rows = matches.flatMap((m) =>
    (m.rows.length ? m.rows : [null]).map((r) => [
      m.teamName,
      m.teamSlug,
      m.teamId,
      m.name,
      m.appId,
      m.ownerToday ? "yes" : "",
      m.nowTeamName,
      m.nowTeamId,
      m.address,
      m.since,
      m.until,
      ...fields.map((f) => r?.[f]),
    ]),
  );
  const changed = rows.flat().some((v) => String(v ?? "").search(FORMULA) >= 0);
  // Without the mark, a spreadsheet reads accents as another alphabet.
  return `\ufeff${[
    ...[...head, ...(changed ? [guard] : [])].map((n) => [n]),
    [
      "team",
      "team_slug",
      "team_id",
      "service",
      "app_id",
      "owner_today_only",
      "team_now",
      "team_now_id",
      "address",
      "since",
      "until",
      ...fields,
    ],
    ...rows,
  ]
    .map((line) => line.map(cell).join(","))
    .join("\n")}`;
}
