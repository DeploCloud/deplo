"use client";

import { gqlAction } from "@/lib/graphql-client";
import type { AgentDef } from "../agents";

export const POLL_MS = 2000;
export const POLL_LIMIT = 150;

export async function probe(
  kind: AgentDef["kind"],
  tokenId: string | null,
  known: string[],
  signal?: AbortSignal,
): Promise<boolean> {
  if (kind === "token") {
    if (!tokenId) return false;
    const res = await gqlAction<{ mcpConnected: boolean }, boolean>(
      /* GraphQL */ `
        query McpConnected($tokenId: ID!) {
          mcpConnected(tokenId: $tokenId)
        }
      `,
      { tokenId },
      (d) => d.mcpConnected,
      { signal },
    );
    return res.ok && res.data === true;
  }
  // By id, not by count: approving a client again replaces its connection.
  type Token = { id: string; mcp: boolean; expired: boolean };
  const res = await gqlAction<{ apiTokens: Token[] }, Token[]>(
    /* GraphQL */ `
      query McpConnections {
        apiTokens {
          id
          mcp
          expired
        }
      }
    `,
    {},
    (d) => d.apiTokens,
    { signal },
  );
  return (
    res.ok &&
    !!res.data?.some((t) => t.mcp && !t.expired && !known.includes(t.id))
  );
}
