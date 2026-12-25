import { Spinner } from "@/components/ui/spinner";

// What the page draws is the extension's own: there is no shape to stand in for.
export default function Loading() {
  return (
    <div aria-busy className="grid flex-1 place-items-center">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  );
}
