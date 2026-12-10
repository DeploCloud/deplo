import Link from "@/components/ui/link";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { BrandLogo } from "@/components/brand/brand-logo";
import { SoftIn } from "@/components/motion/stagger";

export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative grid min-h-dvh place-items-center px-4 pt-10 pb-16">
      <div className="deplo-grid-bg pointer-events-none absolute inset-0" />
      {children}
    </div>
  );
}

/** The sign-in pages around their form: shared with the branding editor's preview. */
export function AuthShell({ children }: { children: React.ReactNode }) {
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
