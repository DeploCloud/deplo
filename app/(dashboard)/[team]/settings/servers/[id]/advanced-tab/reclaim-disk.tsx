"use client";

import * as React from "react";
import { toast } from "sonner";
import { Brush, Loader2 } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import { gqlAction } from "@/lib/graphql-client";
import type { ServerSummary } from "../server-detail-tabs";

export function ReclaimDisk({
  server,
}: {
  server: Pick<ServerSummary, "id" | "name">;
}) {
  const [pending, startTransition] = React.useTransition();

  function cleanUp() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation RunDockerCleanupNow($serverId: String!) {
          runDockerCleanupNow(serverId: $serverId) { id }
        }`,
        { serverId: server.id },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `Cleaning up ${server.name} in the background. Activity shows what it freed.`,
      );
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Brush className="size-4" />
          Reclaim disk
        </CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">
          Deplo cleans up every night, and right away when the disk gets full.
          Your apps and their data stay untouched.{" "}
          <DocsLink topic="servers.cleanup" />
        </p>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={cleanUp} disabled={pending}>
          {pending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Brush className="size-4" />
          )}
          Clean up now
        </Button>
      </CardContent>
    </Card>
  );
}
