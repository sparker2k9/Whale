// The Whale profile this whaled opened at startup, which it serves for the process's life.

let served: string | null = null

export function recordWhaledServedProfile(profileId: string): void {
  served = profileId
}

/** Null before a profile opens: nothing is served yet. */
export function whaledServedProfileId(): string | null {
  return served
}
