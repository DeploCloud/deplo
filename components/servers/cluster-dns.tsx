"use client";

import * as React from "react";
import { toast } from "sonner";
import { CircleCheck, Globe, Loader2, TriangleAlert } from "lucide-react";

import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { CopyButton } from "@/components/shared/copy-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DocsLink } from "@/components/ui/docs-link";
import Link from "@/components/ui/link";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { gql } from "@/lib/graphql-client";
import type { ClusterDnsView, DelegationCheck } from "@/lib/types/cluster-dns";
import { ServerPlaces } from "./server-places";
import { ZoneCertificateLine } from "./zone-certificate";
import { ZoneServerStates, ZoneSteps } from "./zone-live-states";

// A cluster's own DNS zone (ADR-0049): https://deplo.build/docs/operations/clusters/dns-zone

const CHECK_ZONE = /* GraphQL */ `
  query CheckClusterDnsZone($id: String!) {
    checkClusterDnsZone(id: $id) {
      delegated
      parent
      problems
      nameServers {
        name
        address
        answers
      }
    }
  }
`;

const ZONE_HINT =
  "The cluster's servers answer for the domain themselves and name only the healthy ones, so no record changes when a server stops.";

const STATE_LABELS: Record<string, string> = {
  answer: "Answers",
  stale: "Hears half the cluster: repeats the last answer",
  fail: "Hears too few servers: answers with an error",
  warming: "Starting",
  unsupported: "Agent too old",
  unreachable: "Not reachable",
};

/** The records to add at the registrar for one zone, and a check that they are there. */
type ZoneRecord = ClusterDnsView["zones"][number]["records"][number];
const RECORD_SORT = {
  name: (r: ZoneRecord) => r.name,
  type: (r: ZoneRecord) => r.type,
  value: (r: ZoneRecord) => r.value,
};

function DelegateDialog({
  zone,
  dns,
  open,
  onOpenChange,
}: {
  zone: ClusterDnsView["zones"][number];
  dns: ClusterDnsView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [checking, setChecking] = React.useState(false);
  const [check, setCheck] = React.useState<DelegationCheck | null>(null);
  const records = useTableSort(zone.records, RECORD_SORT);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecking(true);
    try {
      const r = await gql<{ checkClusterDnsZone: DelegationCheck }>(
        CHECK_ZONE,
        { id: zone.id },
      );
      setCheck(r.checkClusterDnsZone);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };
  const silent = dns.servers.filter((s) => !s.serving);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form className="grid gap-4" onSubmit={run}>
          <DialogHeader>
            <DialogTitle>Delegate {zone.name}</DialogTitle>
            {zone.keptIn ? (
              <DialogDescription>
                Deplo keeps these records <strong>in Cloudflare</strong>, in{" "}
                {zone.keptIn}. <DocsLink topic="clusters.dnsZoneConnected" />
              </DialogDescription>
            ) : (
              <DialogDescription>
                Add these records <strong>where you bought the domain</strong>,
                then Check. <DocsLink topic="clusters.dnsZoneDelegate" />
              </DialogDescription>
            )}
          </DialogHeader>
          {zone.records.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No server of the cluster answers on port 53 yet, so there is
              nothing to delegate to.
            </p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableHead
                      column="name"
                      sort={records.sort}
                      onSort={records.toggle}
                    >
                      Name
                    </SortableHead>
                    <SortableHead
                      column="type"
                      sort={records.sort}
                      onSort={records.toggle}
                    >
                      Type
                    </SortableHead>
                    <SortableHead
                      column="value"
                      sort={records.sort}
                      onSort={records.toggle}
                    >
                      Value
                    </SortableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {records.rows.map((r) => (
                    <TableRow key={`${r.name}-${r.type}-${r.value}`}>
                      <TableCell className="font-mono text-xs">
                        {r.name}
                        <CopyButton value={r.name} className="ml-1 size-6" />
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {r.type}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {r.value}
                        <CopyButton value={r.value} className="ml-1 size-6" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {silent.length > 0 && (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {silent.map((s) => (
                <li key={s.serverId} className="flex items-start gap-1.5">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-[var(--warning,#d97706)]" />
                  <span>
                    <span className="text-foreground">{s.serverName}</span>{" "}
                    cannot answer:{" "}
                    {s.problem || STATE_LABELS[s.state] || s.state}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {check && (
            <div className="space-y-1.5 text-sm">
              {check.delegated ? (
                <p className="flex items-center gap-1.5">
                  <CircleCheck className="size-4 text-success" />
                  {zone.name} is delegated to the cluster.
                </p>
              ) : (
                <ul className="space-y-1">
                  {check.problems.map((p) => (
                    <li key={p} className="flex items-start gap-1.5">
                      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning,#d97706)]" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              )}
              {check.nameServers
                .filter((n) => !n.answers)
                .map((n) => (
                  <p
                    key={n.name}
                    className="flex items-start gap-1.5 text-muted-foreground"
                  >
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning,#d97706)]" />
                    {n.name} ({n.address}) did not answer Deplo. Port 53 must be
                    open on that server.
                  </p>
                ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button
              type="submit"
              disabled={checking || zone.records.length === 0}
            >
              {checking && <Loader2 className="size-4 animate-spin" />}
              Check
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ZoneRow({
  zone,
  dns,
}: {
  zone: ClusterDnsView["zones"][number];
  dns: ClusterDnsView;
}) {
  const [open, setOpen] = React.useState(false);
  const ns = dns.nameServers.map((n) => n.serverName).join(", ");
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-sm">
          {zone.name}
        </span>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Records
        </Button>
        <DelegateDialog
          zone={zone}
          dns={dns}
          open={open}
          onOpenChange={setOpen}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {zone.keptIn
          ? `Deplo keeps its records in Cloudflare, in ${zone.keptIn}.`
          : "Add its records where you bought the domain: open Records, then Check."}
      </p>
      {ns && (
        <p className="text-xs text-muted-foreground">
          Name {dns.nameServers.length === 1 ? "server" : "servers"}: {ns}. One
          for every two servers, up to four; one that goes offline is replaced
          within a minute.
        </p>
      )}
      <ZoneSteps dns={dns} zone={zone} />
      <ZoneCertificateLine
        zone={zone.name}
        cert={zone.certificate}
        wildcard={dns.wildcard}
      />
    </div>
  );
}

/** The cluster's own DNS zone: made by Deplo under a domain connected in Cloudflare. */
export function ClusterDnsRow({ dns }: { dns: ClusterDnsView }) {
  return (
    <>
      <SettingItem
        icon={Globe}
        title="DNS zone"
        info={ZONE_HINT}
        docs="clusters.dnsZone"
        description="The servers answer for the Apps' domains themselves."
      >
        <div className="space-y-3">
          {dns.zones.map((z) => (
            <ZoneRow key={z.id} zone={z} dns={dns} />
          ))}
          {dns.zones.length > 0 ? (
            <ZoneServerStates dns={dns} />
          ) : (
            <p className="text-sm text-muted-foreground">
              Deplo makes it, named after the cluster, with the first App domain
              under a domain connected in Cloudflare.{" "}
              <Link
                href="/settings/dns"
                className="font-medium text-foreground underline underline-offset-2 hover:no-underline"
              >
                Connect Cloudflare
              </Link>
            </p>
          )}
        </div>
      </SettingItem>
      {dns.zones.length > 0 && <ServerPlaces dns={dns} />}
    </>
  );
}
