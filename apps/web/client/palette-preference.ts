export const PALETTES = [
  { id: "current", label: "Current" },
  { id: "harbor", label: "Harbor" },
  { id: "linen", label: "Linen" },
] as const;

type Palette = (typeof PALETTES)[number]["id"];

const DEFAULT_PALETTE: Palette = "current";
const STORAGE_KEY = "beads-ui.palette";

export function paletteOf(value: unknown): Palette {
  return PALETTES.find(({ id }) => id === value)?.id ?? DEFAULT_PALETTE;
}

export function readPalette(): Palette {
  try {
    return paletteOf(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_PALETTE;
  }
}

export function applyPalette(palette: Palette): void {
  if (palette === "current") delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = palette;
}

export function savePalette(palette: Palette): void {
  applyPalette(palette);
  try {
    window.localStorage.setItem(STORAGE_KEY, palette);
  } catch {
    return;
  }
}
