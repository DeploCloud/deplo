import { OnboardingWizard } from "@/components/auth/onboarding-wizard";
import { AuthFrame } from "@/components/auth/auth-frame";

export function FinishSetupScreen({ email }: { email: string }) {
  return (
    <AuthFrame>
      <div className="z-10 flex w-full justify-center">
        <OnboardingWizard finishEmail={email} />
      </div>
    </AuthFrame>
  );
}
