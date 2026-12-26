import type * as React from "react";
import { useTranslations } from "next-intl";
import type { LogoAccent } from "@/lib/templates/logo-color";
import { Bot } from "lucide-react";
import type { McpAgentId } from "@/lib/mcp/agent-ids";
import {
  AntigravityIcon,
  ClaudeCodeIcon,
  ClaudeIcon,
  CursorIcon,
  GeminiIcon,
  OpenAiIcon,
  VsCodeIcon,
  WindsurfIcon,
} from "@/components/shared/service-icons";

export type AgentId = McpAgentId;

export interface AgentDef {
  id: AgentId;
  // A product name; "other" has none, its label is copy.
  label?: string;
  icon: React.ComponentType<{ className?: string }>;
  brand?: { bg: string; fg: string };
  veil?: LogoAccent;
  kind: "web" | "token";
  file?: string;
  form: "command" | "file";
  language?: string;
  docsUrl: string;
  snippet: (a: { url: string; token: string }) => string;
}

export function useAgentLabel() {
  const t = useTranslations("mcp.agents.other");
  return (a: AgentDef) => a.label ?? t("label");
}

export const TOKEN_PLACEHOLDER = "deplo_your_token";
// The name Claude Code lists the server under: a command argument, not copy.
export const MCP_SERVER = "Deplo";

const webSnippet = ({ url }: { url: string }) => url;

export const AGENTS: AgentDef[] = [
  {
    id: "claude-web",
    label: "Claude",
    icon: ClaudeIcon,
    brand: { bg: "#D97757", fg: "#FFFFFF" },
    veil: { hue: 39 },
    kind: "web",
    form: "file",
    docsUrl:
      "https://support.claude.com/en/articles/11175166-about-custom-connectors-via-remote-mcp-servers",
    snippet: webSnippet,
  },
  {
    id: "chatgpt",
    label: "ChatGPT",
    icon: OpenAiIcon,
    brand: { bg: "#000000", fg: "#FFFFFF" },
    veil: { tone: "dark" },
    kind: "web",
    form: "file",
    docsUrl:
      "https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt",
    snippet: webSnippet,
  },
  {
    id: "claude-code",
    label: "Claude Code",
    icon: ClaudeCodeIcon,
    brand: { bg: "#D97757", fg: "#FFFFFF" },
    veil: { hue: 39 },
    kind: "token",
    form: "command",
    docsUrl: "https://code.claude.com/docs/en/mcp",
    snippet: ({ url, token }) =>
      `claude mcp add --scope user --transport http ${MCP_SERVER} ${url} --header "Authorization: Bearer ${token}"`,
  },
  {
    id: "cursor",
    label: "Cursor",
    icon: CursorIcon,
    brand: { bg: "#000000", fg: "#FFFFFF" },
    veil: { tone: "dark" },
    kind: "token",
    file: "~/.cursor/mcp.json",
    form: "file",
    language: "json",
    docsUrl: "https://cursor.com/docs/mcp",
    snippet: ({ url, token }) =>
      JSON.stringify(
        {
          mcpServers: {
            deplo: {
              url,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
  {
    id: "vscode",
    label: "VS Code",
    icon: VsCodeIcon,
    brand: { bg: "#007ACC", fg: "#FFFFFF" },
    veil: { hue: 249 },
    kind: "token",
    file: "mcp.json",
    form: "file",
    language: "json",
    docsUrl:
      "https://code.visualstudio.com/docs/copilot/customization/mcp-servers",
    snippet: ({ url, token }) =>
      JSON.stringify(
        {
          servers: {
            deplo: {
              type: "http",
              url,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
  {
    id: "windsurf",
    label: "Windsurf",
    icon: WindsurfIcon,
    brand: { bg: "#0B100F", fg: "#FFFFFF" },
    veil: { tone: "dark" },
    kind: "token",
    file: "~/.codeium/windsurf/mcp_config.json",
    form: "file",
    language: "json",
    docsUrl: "https://docs.windsurf.com/windsurf/cascade/mcp",
    snippet: ({ url, token }) =>
      JSON.stringify(
        {
          mcpServers: {
            deplo: {
              serverUrl: url,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
  {
    id: "antigravity",
    label: "Antigravity",
    icon: AntigravityIcon,
    brand: { bg: "#3186FF", fg: "#FFFFFF" },
    veil: { hue: 262 },
    kind: "token",
    file: "~/.gemini/config/mcp_config.json",
    form: "file",
    language: "json",
    docsUrl: "https://antigravity.google/docs/mcp",
    snippet: ({ url, token }) =>
      JSON.stringify(
        {
          mcpServers: {
            deplo: {
              serverUrl: url,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    icon: GeminiIcon,
    brand: { bg: "#8E75B2", fg: "#FFFFFF" },
    veil: { hue: 303 },
    kind: "token",
    file: "~/.gemini/settings.json",
    form: "file",
    language: "json",
    docsUrl:
      "https://google-gemini.github.io/gemini-cli/docs/tools/mcp-server.html",
    snippet: ({ url, token }) =>
      JSON.stringify(
        {
          mcpServers: {
            deplo: {
              httpUrl: url,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
  {
    id: "codex-cli",
    label: "Codex CLI",
    icon: OpenAiIcon,
    brand: { bg: "#000000", fg: "#FFFFFF" },
    veil: { tone: "dark" },
    kind: "token",
    file: "~/.codex/config.toml",
    form: "file",
    language: "toml",
    docsUrl: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli",
    snippet: ({ url, token }) =>
      [
        "[mcp_servers.deplo]",
        `url = "${url}"`,
        `http_headers = { "Authorization" = "Bearer ${token}" }`,
      ].join("\n"),
  },
  {
    id: "other",
    icon: Bot,
    kind: "token",
    form: "file",
    docsUrl: "https://modelcontextprotocol.io/docs/concepts/transports",
    snippet: ({ url, token }) =>
      `URL:    ${url}\nHeader: Authorization: Bearer ${token}`,
  },
];
