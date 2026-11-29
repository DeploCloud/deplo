"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { Globe } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import type { ServerSummary } from "../server-detail-tabs";

type Mode = "ipv4" | "ipv6" | "manual";

interface Choices {
  ipv4: string | null;
  ipv6: string | null;
  inUse: string | null;
}

const kindOf = (address: string | null | undefined): Mode =>
  address?.includes(":") ? "ipv6" : "ipv4";

export function AddressFamilyPanel({ server }: { server: ServerSummary }) {
  const router = useRouter();
  const saved: Mode = server.preferredAddress
    ? "manual"
    : (server.generatedAddressFamily ?? kindOf(server.generatedAddress));
  // What the last change here set, until the refreshed server says it too.
  const [done, setDone] = React.useState<Mode | null>(null);
  const [prevSaved, setPrevSaved] = React.useState(saved);
  if (saved !== prevSaved) {
    setPrevSaved(saved);
    setDone(null);
  }
  const effective = done ?? saved;
  const [editing, setEditing] = React.useState(false);
  const [typed, setTyped] = React.useState(server.preferredAddress ?? "");
  const [asked, setAsked] = React.useState<{
    mode: Mode;
    address: string;
  } | null>(null);
  const [choices, setChoices] = React.useState<Choices | null>(null);

  const load = React.useCallback(async () => {
    const res = await gqlAction<{
      server: { generatedAddresses: Choices } | null;
    }>(
      /* GraphQL */ `
        query ServerGeneratedAddresses($id: String!) {
          server(id: $id) {
            generatedAddresses {
              ipv4
              ipv6
              inUse
            }
          }
        }
      `,
      { id: server.id },
    );
    if (res.ok && res.data?.server)
      setChoices(res.data.server.generatedAddresses);
  }, [server.id]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const shown: Mode = asked?.mode ?? (editing ? "manual" : effective);

  function pick(next: string) {
    const m = next as Mode;
    setEditing(m === "manual");
    const address = m === "manual" ? null : choices?.[m];
    if (m !== effective && address) setAsked({ mode: m, address });
  }

  const found = (kind: "ipv4" | "ipv6") =>
    choices ? (choices[kind] ?? "not found") : "checking";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Globe className="size-4" />
          Generated domains
          <InfoTip
            content="Pick IPv6 when visitors reach this server over IPv6 only, or type the address when it sits behind a router."
            docs="servers.generatedAddresses"
          />
        </CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">
          The IP address your apps&apos; free *.deplo.site domains point at.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Select value={shown} onValueChange={pick}>
          <SelectTrigger
            className="w-full sm:w-auto sm:min-w-80"
            aria-label="Address of the generated domains"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["ipv4", "ipv6"] as const).map((kind) => (
              <SelectItem key={kind} value={kind} disabled={!choices?.[kind]}>
                Automatic {kind === "ipv4" ? "IPv4" : "IPv6"}
                <span className="ml-2 font-mono text-muted-foreground">
                  {found(kind)}
                </span>
              </SelectItem>
            ))}
            <SelectItem value="manual">Manual</SelectItem>
          </SelectContent>
        </Select>
        {shown === "manual" && (
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              setAsked({ mode: "manual", address: typed.trim() });
            }}
          >
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="203.0.113.7 or 2001:db8::1"
              aria-label="IP address"
              className="font-mono sm:w-80"
              autoFocus={editing}
            />
            <Button
              type="submit"
              disabled={
                !typed.trim() || typed.trim() === server.preferredAddress
              }
            >
              Save
            </Button>
          </form>
        )}
      </CardContent>
      <ConfirmAction
        open={asked !== null}
        onOpenChange={(v) => !v && setAsked(null)}
        title={`Point ${server.name}'s generated domains at ${asked?.address}?`}
        description="Every *.deplo.site domain of its apps changes to the new address now."
        confirmLabel="Change"
        variant="default"
        successMessage="Generated domains updated"
        onConfirm={async () => {
          const manual = asked?.mode === "manual";
          const res = manual
            ? await gqlAction(
                /* GraphQL */ `
                  mutation SetServerPreferredAddress(
                    $id: String!
                    $address: String
                  ) {
                    setServerPreferredAddress(id: $id, address: $address)
                  }
                `,
                { id: server.id, address: asked?.address },
              )
            : await gqlAction(
                /* GraphQL */ `
                  mutation SetServerAddressFamily(
                    $id: String!
                    $family: AddressFamily
                  ) {
                    setServerAddressFamily(id: $id, family: $family)
                  }
                `,
                { id: server.id, family: asked?.mode },
              );
          if (res.ok) {
            setDone(asked?.mode ?? null);
            setEditing(false);
            await load();
            router.refresh();
          }
          return res;
        }}
      />
    </Card>
  );
}
