import { useTranslations } from "next-intl";

import { Dot, FlatArt, INK, Line, Plate } from "@/components/art/flat";
import { cn } from "@/lib/utils";

const DROP =
  "transition-transform duration-300 ease-out group-hover:translate-y-2 group-data-[active]:translate-y-2 motion-reduce:transition-none";

/** An archive over the tray it goes in; hovering or dragging over the zone lowers it. */
export function UploadGraphic({ className }: { className?: string }) {
  const t = useTranslations("newApp.upload");
  return (
    <FlatArt
      label={t("art")}
      view="46 8 148 138"
      className={cn("w-36", className)}
    >
      <path
        d="M52 100V130Q52 140 62 140H178Q188 140 188 130V100H156Q150 100 148 106T140 114H100Q94 114 92 106T84 100Z"
        fill={INK.fill}
        stroke={INK.line}
      />
      <g className={DROP}>
        <path
          d="M94 14H132L148 30V88Q148 94 142 94H100Q94 94 94 88Z"
          fill={INK.fill}
          stroke="var(--violet)"
        />
        <Line d="M132 14V30H148" ink="var(--violet)" />
        <Line d="M114 22h6M120 30h-6M114 38h6M120 46h-6" ink={INK.text} />
        <Plate
          x={111}
          y={54}
          w={12}
          h={18}
          q={3}
          ink={INK.text}
          fill={INK.page}
        />
        <Dot x={117} y={66} r={1.8} />
      </g>
    </FlatArt>
  );
}
