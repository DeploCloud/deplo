import type * as React from "react";

import { AuthChrome } from "@/components/auth/auth-chrome";
import { InvalidLinkGraphic } from "@/components/auth/invalid-link-graphic";
import { Button } from "@/components/ui/button";
import { Stagger } from "@/components/motion/stagger";

/** A link that no longer works: the broken chain, what happened, and one way on (`action` is the link). */
export function InvalidLink({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action: React.ReactNode;
}) {
  return (
    <>
      <AuthChrome />
      <div className="w-full max-w-sm text-center">
        <Stagger>
          <InvalidLinkGraphic className="mx-auto mb-5 h-auto w-44" />
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {title}
          </h1>
          <p className="mt-1 text-sm text-balance text-muted-foreground">
            {body}
          </p>
          <Button asChild variant="outline" className="mt-6 w-full">
            {action}
          </Button>
        </Stagger>
      </div>
    </>
  );
}
