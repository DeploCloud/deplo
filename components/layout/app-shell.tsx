import * as React from "react";
import { Sidebar } from "./sidebar";
import { SidebarProvider } from "./sidebar-state";
import { Topbar } from "./topbar";
import { ShellFrame } from "./shell-frame";
import { UpdateProvider } from "./update-state";
import { NavigationHistoryTracker } from "./navigation-history";
import { NavProgress } from "./nav-progress";
import { ScrollToTop } from "./scroll-to-top";
import { MobileNav } from "./mobile-nav";
import { GitConnectToast } from "@/components/shared/git-connect-toast";
import { DeployActivityProvider } from "./deploy-activity";
import { TeamPulseProvider } from "./team-pulse";
import { MigrationActivityProvider } from "./migration-activity";
import { LogsDisplayVars } from "@/components/shared/logs-display";
import { SaveBarProvider } from "@/components/shared/save-bar/save-bar";
import { CommandPalette } from "@/components/command-palette/command-palette/palette-dialog";
import type { BreadcrumbGraph } from "@/lib/breadcrumb-model";
import type { PublicUser } from "@/lib/types/identity";
import type { TeamIdentity, TeamSummary } from "@/lib/types/team";

export function AppShell({
  user,
  team,
  teams,
  breadcrumb,
  capabilities,
  isAdmin,
  hasPasskey = false,
  banner,
  preview = false,
  children,
}: {
  user: PublicUser;
  team: TeamIdentity;
  teams: TeamSummary[];
  breadcrumb: BreadcrumbGraph;
  capabilities: string[];
  isAdmin: boolean;
  // A passkey that works here already counts as a second factor (ADR-0024).
  hasPasskey?: boolean;
  // Shown between the top bar and the page, e.g. while a Deplo move pauses changes.
  banner?: React.ReactNode;
  // The branding editor's Overview (inside a PreviewPath): the shell minus what reaches past it.
  preview?: boolean;
  children: React.ReactNode;
}) {
  return (
    <SidebarProvider>
      <LogsDisplayVars />
      {!preview && (
        <React.Suspense fallback={null}>
          <NavProgress />
          <ScrollToTop />
        </React.Suspense>
      )}
      <TeamPulseProvider key={team.id} userId={user.id}>
        <DeployActivityProvider key={team.id}>
          <MigrationActivityProvider key={team.id}>
            <UpdateProvider enabled={isAdmin}>
              <SaveBarProvider>
                <ShellFrame
                  contentKey={team.id}
                  banner={banner}
                  sidebar={
                    <>
                      {!preview && <NavigationHistoryTracker />}
                      {!preview && <GitConnectToast />}
                      <Sidebar
                        capabilities={capabilities}
                        isAdmin={isAdmin}
                        hasSecondFactor={user.twoFactorEnabled || hasPasskey}
                      />
                    </>
                  }
                  header={
                    <Topbar
                      user={user}
                      team={team}
                      teams={teams}
                      breadcrumb={breadcrumb}
                      capabilities={capabilities}
                      isAdmin={isAdmin}
                    />
                  }
                >
                  {children}
                </ShellFrame>
                {!preview && (
                  <MobileNav
                    user={user}
                    team={team}
                    teams={teams}
                    capabilities={capabilities}
                    isAdmin={isAdmin}
                    hasSecondFactor={user.twoFactorEnabled || hasPasskey}
                  />
                )}
                {!preview && (
                  <CommandPalette
                    userId={user.id}
                    team={team}
                    teams={teams}
                    breadcrumb={breadcrumb}
                    capabilities={capabilities}
                    isAdmin={isAdmin}
                  />
                )}
              </SaveBarProvider>
            </UpdateProvider>
          </MigrationActivityProvider>
        </DeployActivityProvider>
      </TeamPulseProvider>
    </SidebarProvider>
  );
}
