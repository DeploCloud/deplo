import Link from "@/components/ui/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isSetupNeeded } from "@/lib/auth/setup";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { BrandLogo } from "@/components/brand/brand-logo";
import { AuthFrame } from "@/components/auth/auth-frame";
import { SoftIn } from "@/components/motion/stagger";
import { PATH_HEADER, signedInLanding } from "@/lib/team-path";

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (user) {
    const landing = signedInLanding((await headers()).get(PATH_HEADER));
    if (landing) redirect(landing);
  }
  if (await isSetupNeeded()) redirect("/setup");

  return (
    <AuthFrame>
      <AuthChrome />
      <div className="relative z-10 w-full max-w-sm">
        <SoftIn className="mb-8 flex justify-center">
          <Link href="/" className="cursor-pointer">
            <BrandLogo className="text-3xl" />
          </Link>
        </SoftIn>
        {children}
      </div>
    </AuthFrame>
  );
}
