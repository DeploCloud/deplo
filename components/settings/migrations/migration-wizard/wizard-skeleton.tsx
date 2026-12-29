"use client";

import { AnimatedHeight } from "@/components/shared/animated-height";
import {
  GRAPHIC_SIZE,
  MigrationGraphic,
} from "@/components/settings/migrations/migration-graphic";
import { SourceStep } from "@/components/settings/migrations/source-step";

const IDLE_MOVE = {
  source: null,
  activeTargetId: null,
  readiness: { ready: true, reason: null },
  openOutbound: false,
};

// The landing every visit without a run in flight opens on.
export function MigrationWizardSkeleton() {
  return (
    <div className="mx-auto flex w-full flex-col items-center gap-8 pt-8">
      <MigrationGraphic state="connect" kind={null} className={GRAPHIC_SIZE} />
      <div inert className="relative z-10 w-full max-w-xl min-w-0">
        <AnimatedHeight scroll={false} className="space-y-6">
          <div>
            <SourceStep
              move={IDLE_MOVE}
              view="sources"
              onViewChange={() => {}}
              onPick={() => {}}
            />
          </div>
        </AnimatedHeight>
      </div>
    </div>
  );
}
