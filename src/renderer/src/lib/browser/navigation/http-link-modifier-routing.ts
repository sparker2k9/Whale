/** Shift traditionally forces system browser; the inversion setting instead chooses the other destination when system is already default. */
export function resolveModifierRouting(
  modifierHeld: boolean,
  openLinksInApp: boolean,
  modifierInverts: boolean
): { wantsWhale: boolean; wantsSystemBrowser: boolean } {
  if (!modifierHeld) {
    return { wantsWhale: false, wantsSystemBrowser: false }
  }
  if (!modifierInverts) {
    return { wantsWhale: false, wantsSystemBrowser: true }
  }
  return { wantsWhale: !openLinksInApp, wantsSystemBrowser: openLinksInApp }
}
