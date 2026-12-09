import { EmptyState } from "@/components/shared/empty-state";
import { HostUnavailableArt } from "@/components/art/team";

export function HostUnavailable({
  title,
  reason,
}: {
  title: string;
  reason: string;
}) {
  return (
    <EmptyState
      graphic={<HostUnavailableArt />}
      title={title}
      description={reason}
      className="py-10"
    />
  );
}
