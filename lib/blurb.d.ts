// Hand-written declarations so TS pages can import the untyped .mjs module.
export const BLURB_MAX: number;
export function blurbOf(item?: { summary?: string | null; description?: string | null }): string | null;
