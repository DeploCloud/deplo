import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { moveStatus } from "@/lib/data/deplo-move/target-status";
import { AuthChrome } from "@/components/auth/auth-chrome";
import { BrandLogo } from "@/components/brand/brand-logo";
import {
  MoveProgress,
  type MoveView,
} from "@/components/deplo-move/move-progress";

export async function generateMetadata() {
  const t = await getTranslations("auth.moving");
  // The title names the brand already, so it skips the "- <brand>" suffix.
  return { title: { absolute: t("metaTitle") } };
}

// Public on purpose: the id is unguessable, and the copy signs everyone out (ADR-0035).
export default async function MovingPage(props: PageProps<"/moving/[id]">) {
  const { id } = await props.params;
  const status = await moveStatus(id);
  if (!status) notFound();
  const view: MoveView & { startedBy?: string } = { ...status };
  delete view.startedBy;

  return (
    <div className="relative flex min-h-dvh flex-col">
      <div className="deplo-grid-bg pointer-events-none absolute inset-0" />
      <AuthChrome />
      <header className="relative z-10 px-6 py-5">
        <BrandLogo />
      </header>
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 pt-8 pb-16">
        <div className="w-full max-w-xl">
          <MoveProgress initial={view} />
        </div>
      </main>
    </div>
  );
}
