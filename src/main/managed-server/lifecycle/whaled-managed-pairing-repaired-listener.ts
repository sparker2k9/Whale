let listener: (environmentId: string) => void | Promise<void> = () => {}

export function setManagedWhaledPairingRepairedListener(
  next: (environmentId: string) => void | Promise<void>
): void {
  listener = next
}

export function notifyManagedWhaledPairingRepaired(environmentId: string): void | Promise<void> {
  return listener(environmentId)
}
