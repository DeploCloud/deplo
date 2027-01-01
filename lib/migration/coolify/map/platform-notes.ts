import type { CoolifyApplication } from "../api-types";
import { reportText } from "../../report-text";

const NOT_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/;

function decodeLabels(raw: string | null | undefined): string[] {
  const text = raw?.trim();
  if (!text) return [];
  const decoded = Buffer.from(text, "base64").toString("utf8");
  const usable = decoded.trim() !== "" && !NOT_TEXT.test(decoded);
  return (usable ? decoded : text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export function coolifyNotes(row: CoolifyApplication): string[] {
  const notes: string[] = [];

  const generated = new RegExp(
    `^(traefik\\.enable=|traefik\\.http\\.(routers|services)\\.${row.uuid}|traefik\\.http\\.routers\\.https-|traefik\\.http\\.routers\\.http-|traefik\\.http\\.services\\.https-|traefik\\.http\\.services\\.http-|traefik\\.http\\.middlewares\\.(gzip|redirect-to-https|redirect-to-http|http-basic-auth-)|caddy_)`,
    "i",
  );
  const labels = decodeLabels(row.custom_labels)
    .filter((l) => !generated.test(l))
    .map((l) =>
      /\.(basicauth|digestauth)\.users(file)?=/i.test(l)
        ? l.replace(/=.*$/, "=<credentials>")
        : l,
    );
  if (labels.length > 0)
    notes.push(reportText("app.labels", { labels: labels.join(", ") }));

  if (row.custom_docker_run_options?.trim())
    notes.push(
      reportText("app.runOptions", {
        options: row.custom_docker_run_options.trim(),
      }),
    );

  if (row.custom_network_aliases?.trim())
    notes.push(
      reportText("app.aliases", { aliases: row.custom_network_aliases.trim() }),
    );

  for (const [value, container, when] of [
    [
      row.pre_deployment_command,
      row.pre_deployment_command_container,
      "before",
    ],
    [
      row.post_deployment_command,
      row.post_deployment_command_container,
      "after",
    ],
  ] as const)
    if (value?.trim())
      notes.push(
        reportText("app.deployCommand", {
          when,
          service: container?.trim() || "none",
          command: value.trim(),
        }),
      );

  if (row.redirect === "www" || row.redirect === "non-www")
    notes.push(reportText("app.wwwRedirect", { to: row.redirect }));

  if (row.limits_cpuset?.trim())
    notes.push(reportText("app.cpuset", { cpus: row.limits_cpuset.trim() }));
  if (row.limits_memory_swap?.trim() && row.limits_memory_swap.trim() !== "0")
    notes.push(
      reportText("app.swap", { limit: row.limits_memory_swap.trim() }),
    );

  if (
    row.build_pack === "static" &&
    row.custom_nginx_configuration?.trim() !== undefined &&
    row.custom_nginx_configuration?.trim()
  )
    notes.push(reportText("app.webServerConfig"));

  if (row.build_pack === "dockerfile" && !row.git_repository?.trim())
    notes.push(reportText("app.typedDockerfile"));

  if (row.health_check_enabled) {
    const also = (what: string, value: string | number) =>
      notes.push(reportText("app.healthCheck", { what, value }));
    if (row.health_check_method && row.health_check_method !== "GET")
      also("method", row.health_check_method);
    if (row.health_check_scheme && row.health_check_scheme !== "http")
      also("scheme", row.health_check_scheme);
    if (row.health_check_host && row.health_check_host !== "localhost")
      also("host", row.health_check_host);
    if (row.health_check_return_code && row.health_check_return_code !== 200)
      also("code", row.health_check_return_code);
    if (row.health_check_response_text?.trim())
      also("text", row.health_check_response_text.trim());
  }

  return notes;
}
