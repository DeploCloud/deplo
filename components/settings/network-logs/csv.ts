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

/** Every row with who it belongs to; `notes` say on top what the results leave out. */
export function networkLogsCsv(
  fields: LogField[],
  matches: Pick<NetworkLogMatch, "teamName" | "name" | "since" | "rows">[],
  notes: string[],
): string {
  return [
    ...notes.map((n) => [n]),
    ["team", "service", "since", ...fields],
    ...matches.flatMap((m) =>
      (m.rows.length ? m.rows : [null]).map((r) => [
        m.teamName,
        m.name,
        m.since,
        ...fields.map((f) => r?.[f]),
      ]),
    ),
  ]
    .map((line) => line.map(cell).join(","))
    .join("\n");
}
