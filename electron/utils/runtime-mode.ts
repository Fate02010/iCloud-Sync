/** Fake Provider is an E2E-only dependency and must never be reachable from a packaged app. */
export function isFakeProviderEnabled(isPackaged: boolean, requested: string | undefined): boolean {
  return !isPackaged && requested === '1'
}
