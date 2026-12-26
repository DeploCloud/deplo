import { Globe } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FlatArt,
  Glyph,
  INFO,
  INK,
  Mark,
  Plate,
  Window,
  Words,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { blink } from "@/components/art/moves";

/** The panel at its old address, fading, and in front of it at the new one. */
export function PanelMoveGraphic() {
  const t = useTranslations("platform.impact");
  return (
    <FlatArt
      label={t("art")}
      view="16 18 208 126"
      className="h-24 w-auto max-w-full sm:h-28"
    >
      <Window x={20} y={22} w={150} h={92} dash="3 3.5" />
      <Plate x={32} y={44} w={84} h={14} q={7} fill={INK.page} />
      <Window x={70} y={48} w={150} h={92} ink={INK.text} />
      <Plate x={82} y={70} w={126} h={18} q={9} fill={INK.page} ink={INFO} />
      <Glyph icon={Globe} x={94} y={79} size={10} ink={INFO} />
      <Words x={104} y={79} w={62} ink={INK.text} />
      <Moving move={blink()}>
        <rect x={169} y={74} width={2} height={10} fill={INFO} />
      </Moving>
      <Mark x={145} y={114} size={24} />
    </FlatArt>
  );
}
