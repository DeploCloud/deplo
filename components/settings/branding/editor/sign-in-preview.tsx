"use client";

import LoginPage from "@/app/(auth)/login/page";
import { AuthShell } from "@/components/auth/auth-frame";

/** The real sign-in page, drawn with the draft brand. */
export function SignInPreview() {
  return (
    <AuthShell>
      <LoginPage />
    </AuthShell>
  );
}
