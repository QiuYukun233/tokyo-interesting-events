// Hand-written declarations so TS pages can import the untyped .mjs module.
export type NavItem = { key: string; href: string; label: string; current: boolean };
export const NAV_ITEMS: readonly { key: string; href: string; label: string; personal?: boolean; ownerOnly?: boolean }[];
export function navFor(viewer?: { role?: 'owner' | 'member' | null; current?: string | null }): NavItem[];
export function whoLabel(me?: { role?: string; name?: string } | null): string;
