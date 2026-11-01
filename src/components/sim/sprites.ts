// Top-down ship art for the test flight, by hull def, drawn nose up (public/sim/). A hull without one is
// drawn as a chevron.
const SPRITES: Record<string, string> = {
  // BELTANE
  "1391896267509910204": "/sim/beltane.webp",
};

const loaded = new Map<string, HTMLImageElement>();

/** The hull's sprite, loading (draw.ts waits until it has loaded), or null when it has none. */
export function spriteFor(hullDef: string): HTMLImageElement | null {
  const src = SPRITES[hullDef];
  if (!src || typeof Image === "undefined") return null;
  let image = loaded.get(src);
  if (!image) {
    image = new Image();
    image.src = src;
    loaded.set(src, image);
  }
  return image;
}

export const hasSprite = (hullDef: string) => hullDef in SPRITES;
