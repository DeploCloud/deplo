// A button label that gives way to its icon on a phone; screen readers still hear it.
export function CompactLabel({ children }: { children: React.ReactNode }) {
  return <span className="max-md:sr-only">{children}</span>;
}
