import { ScrollFade } from "@/components/ui/scroll-fade";

export function TemplateScreenshots({
  images,
  name,
}: {
  images: string[];
  name: string;
}) {
  return (
    <ScrollFade className="-mx-1 flex snap-x snap-mandatory gap-3 px-1">
      {images.map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          src={src}
          alt={`${name} screenshot ${i + 1}`}
          loading="lazy"
          draggable={false}
          className="h-64 w-auto shrink-0 snap-start rounded-lg border border-border object-cover"
        />
      ))}
    </ScrollFade>
  );
}
