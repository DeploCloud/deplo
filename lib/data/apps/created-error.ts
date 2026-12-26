import { errorParam, UserError } from "../../i18n/user-error";

/** The App was saved and something after that failed: it names the App, so nobody creates it a second time. */
export class AppCreatedError extends UserError {
  constructor(
    readonly app: { name: string; slug: string },
    cause: unknown,
  ) {
    super("apps.createdUnfinished", {
      app: app.name,
      error: errorParam(cause),
    });
    this.name = "AppCreatedError";
  }
}
