export type WhaledTunnelTransport = 'tcp_forward' | 'stdio_bridge'

const transports = new Map<string, WhaledTunnelTransport>()

export function rememberWhaledTunnelTransport(
  targetId: string,
  transport: WhaledTunnelTransport
): void {
  transports.set(targetId, transport)
}

export function knownWhaledTunnelTransport(targetId: string): WhaledTunnelTransport | null {
  return transports.get(targetId) ?? null
}
