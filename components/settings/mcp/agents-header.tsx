import { PageHeader } from "@/components/shared/page-header";

export const AGENTS_DESCRIPTION =
  "Connect your AI agents to Deplo, with a connection only you control. It reaches every team that allows it.";

export function AgentsHeader({ actions }: { actions: React.ReactNode }) {
  return (
    <PageHeader
      docs="mcp.overview"
      title="AI agents"
      description={AGENTS_DESCRIPTION}
      actions={actions}
    />
  );
}
