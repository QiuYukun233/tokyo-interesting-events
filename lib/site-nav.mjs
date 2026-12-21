// The one navigation every page shares. Pure, so the rules about who sees
// which entry are tested without a browser.

/** `personal` pages show a person's own data and need a token. */
export const NAV_ITEMS = Object.freeze([
  { key: 'home', href: '/', label: '首页' },
  { key: 'queue', href: '/queue', label: '探索队列', personal: true },
  { key: 'wantlist', href: '/wantlist', label: '想去清单', personal: true },
  { key: 'hobbies', href: '/hobbies', label: '爱好路线', personal: true },
  { key: 'follows', href: '/follows', label: '跟踪的人', personal: true },
  { key: 'calendar', href: '/calendar', label: '年度日历' },
  { key: 'pool', href: '/pool', label: '全部活动' },
  { key: 'people', href: '/people', label: '朋友们', personal: true, ownerOnly: true },
]);

/**
 * Entries for one viewer. Members and signed-out visitors never see the
 * owner-only entry; everything else is always listed, so nobody has to know
 * a URL to reach a feature.
 *
 * @param {{ role?: 'owner'|'member'|null, current?: string|null }} [viewer]
 * @returns {{ key: string, href: string, label: string, current: boolean }[]}
 */
export function navFor({ role = null, current = null } = {}) {
  return NAV_ITEMS
    .filter((item) => !item.ownerOnly || role === 'owner')
    .map(({ key, href, label }) => ({ key, href, label, current: key === current }));
}

/** What the corner of the bar says about who is signed in on this device. */
export function whoLabel(me) {
  if (!me || !me.name) return '未登录';
  return me.name;
}
