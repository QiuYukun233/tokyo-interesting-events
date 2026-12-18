// Hand-written declarations so TS pages can import the untyped .mjs module.
export const ART_COLORS: readonly string[];
export const ART_SYMBOLS: readonly string[];
export function artFor(item?: { id?: string; tags?: string[] }): { color: string; symbol: string };
export function dateBlock(isoDate?: string | null): { date: string; dow: string } | null;
