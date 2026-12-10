import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isSetupNeeded } from "@/lib/auth/setup";
import { AuthShell } from "@/components/auth/auth-frame";

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (user) redirect("/");
  if (await isSetupNeeded()) redirect("/setup");

  return <AuthShell>{children}</AuthShell>;
}
