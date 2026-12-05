import { EmptyState } from "@/components/shared/empty-state";
import { HostUnavailableArt } from "@/components/art/team";

export function HostUnavailable({
  what,
  reason,
}: {
  what: string;
  reason: string;
}) {
  return (
    <EmptyState
      graphic={<HostUnavailableArt />}
      title={`${what} unavailable`}
      description={reason}
      className="py-10"
    />
  );
}
