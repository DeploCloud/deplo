import type * as React from "react";

/** What a page says when it cannot show itself: a drawing, a line, and the way on. */
export function ScreenMessage({
  graphic,
  title,
  description,
  children,
}: {
  graphic: React.ReactNode;
  title: React.ReactNode;
  description: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex w-full flex-col items-center text-center">
      {graphic}
      <h1 className="mt-8 text-2xl font-semibold tracking-tight text-balance">
        {title}
      </h1>
      <p className="mt-2 max-w-80 text-sm text-balance text-muted-foreground">
        {description}
      </p>
      {children && (
        <div className="mt-6 flex w-full flex-col items-center gap-4">
          {children}
        </div>
      )}
    </div>
  );
}
