import { DEFAULT_LOCALE } from "../i18n/locales";
import {
  translateError,
  type ErrorKey,
  type ErrorParams,
} from "../i18n/user-error";
import { errorMessage } from "../utils";

type KeyUnder<K, P extends string> = K extends `${P}${infer Rest}`
  ? Rest
  : never;
export type ReportKey = KeyUnder<ErrorKey, "migrations.report.">;

/** A report line, in the English the run stores: a reader gets it in their language from the same message. */
export function reportText(key: ReportKey, params?: ErrorParams): string {
  return translateError(
    DEFAULT_LOCALE,
    `migrations.report.${key}` as ErrorKey,
    { panel: "{panel}", ...params },
  );
}

/** Why it failed, as the `error` of another line: that line brings its own full stop. */
export function reason(e: unknown): string {
  return errorMessage(e, reportText("reason.none")).replace(/\.$/, "");
}

/** Sentences that stand on their own go one per line: each line is translated by itself. */
export function lines(...parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join("\n");
}
