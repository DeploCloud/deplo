import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { ScrollFade } from "@/components/ui/scroll-fade";

const COMPONENTS: Components = {
  h1: ({ children }) => (
    <h3 className="pt-2 text-base font-semibold text-foreground lg:text-lg">
      {children}
    </h3>
  ),
  h2: ({ children }) => (
    <h3 className="pt-2 text-base font-semibold text-foreground lg:text-lg">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="pt-1 text-sm font-semibold text-foreground">{children}</h4>
  ),
  p: ({ children }) => <p>{children}</p>,
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  ul: ({ children }) => (
    <ul className="list-disc space-y-1 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal space-y-1 pl-5">{children}</ol>
  ),
  code: ({ children }) => (
    <code className="rounded bg-secondary px-1 py-0.5 font-mono text-xs text-foreground">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-xl border border-border bg-surface p-3 font-mono text-xs">
      {children}
    </pre>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-border pl-3 italic">
      {children}
    </blockquote>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-foreground underline underline-offset-2 hover:text-foreground/80"
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <ScrollFade>
      <table className="w-full border-collapse text-left">{children}</table>
    </ScrollFade>
  ),
  th: ({ children }) => (
    <th className="border-b border-border py-1.5 pr-4 text-xs font-medium text-foreground">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border py-1.5 pr-4 align-top">{children}</td>
  ),
};

// Inline: one line of a list someone else typed, so only the marks inside a sentence.
const INLINE = ["code", "strong", "em", "a"];

export function RemoteMarkdown({
  source,
  inline = false,
}: {
  source: string;
  inline?: boolean;
}) {
  if (inline)
    return (
      <Markdown
        allowedElements={INLINE}
        unwrapDisallowed
        components={COMPONENTS}
      >
        {source}
      </Markdown>
    );
  return (
    <div className="space-y-4 text-sm leading-relaxed text-muted-foreground">
      <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {source}
      </Markdown>
    </div>
  );
}
