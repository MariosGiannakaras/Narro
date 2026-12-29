import type { CSSProperties } from "react";
import { BUILTIN_LIST_ICONS } from "./builtinListIconCatalog";
import LIST_EMOJI from "./listEmojiCatalog.json";
export { BUILTIN_LIST_ICONS, LIST_EMOJI };

const EMOJI_MAP = new Map(LIST_EMOJI.map((entry) => [entry.id, entry]));
export function isBuiltinListIconId(id: string) {
  return ICON_MAP.has(id) || EMOJI_MAP.has(id);
}

const ICON_MAP = new Map(BUILTIN_LIST_ICONS.map((icon) => [icon.id, icon]));
export function BuiltinListIcon({ id, className, style }: {
  id: string;
  className?: string;
  style?: CSSProperties;
}) {
  const emoji = EMOJI_MAP.get(id);
  if (emoji) {
    return <span aria-hidden="true" className={className} style={style}>{emoji.glyph}</span>;
  }
  const icon = ICON_MAP.get(id);
  if (!icon) return null;
  return (
    <svg className={className} style={style} viewBox={icon.viewBox}
      aria-hidden="true" focusable="false"
      fill={icon.filled ? "currentColor" : "none"}
      stroke={icon.filled ? "none" : "currentColor"}
      strokeWidth={icon.filled ? undefined : 1.85}
      strokeLinecap="round" strokeLinejoin="round"
      // Only prebundled compile-time static geometry from local allowlist.
      dangerouslySetInnerHTML={{ __html: icon.markup }} />
  );
}
