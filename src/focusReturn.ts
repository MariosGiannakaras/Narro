// A closing surface must not restore focus into a hidden or inert route,
// nor replace focus the user has already moved into a different surface.
export function isAvailableFocusTarget(target: HTMLElement | null): target is HTMLElement {
  return Boolean(target?.isConnected && !target.closest('[hidden], [inert], [aria-hidden="true"]')
    && !target.matches(':disabled, [aria-disabled="true"]') && target.getClientRects().length > 0
    && getComputedStyle(target).visibility === "visible");
}

export function restoreAvailableFocus(opener: HTMLElement | null, fallback?: HTMLElement | null): boolean {
  for (const target of [opener, fallback ?? null]) {
    if (!isAvailableFocusTarget(target)) continue;
    target.focus({ preventScroll: true });
    if (document.activeElement === target) return true;
  }
  return false;
}
