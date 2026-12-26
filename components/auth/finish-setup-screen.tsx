"use client";

import dynamic from "next/dynamic";

import { AuthFrame } from "@/components/auth/auth-frame";

// Every team page may show it and almost none does, so its code waits to be asked for.
const OnboardingWizard = dynamic(() =>
  import("@/components/auth/onboarding-wizard").then((m) => m.OnboardingWizard),
);

export function FinishSetupScreen({ email }: { email: string }) {
  return (
    <AuthFrame>
      <div className="z-10 flex w-full justify-center">
        <OnboardingWizard finishEmail={email} />
      </div>
    </AuthFrame>
  );
}
