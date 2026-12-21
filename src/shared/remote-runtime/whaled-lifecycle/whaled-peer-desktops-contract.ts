import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

// Why: a WSL host's server is one per Linux login, so other Whale desktops may share it.
export const WHALED_PEER_DESKTOPS_METHOD = 'host.peerDesktops'
// A desktop names its installation on its long-lived control socket, so peers tell installations apart.
export const WHALED_DECLARE_CLIENT_METHOD = 'host.declareClient'

const ClientInstanceIdSchema = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9_-]{8,128}$/))

export const WhaledDeclareClientParamsSchema = lazyZodSchema(() =>
  z.object({ clientInstanceId: ClientInstanceIdSchema }).strict()
)

/** The caller's own installation, so none of its sockets count as another desktop. */
export const WhaledPeerDesktopsParamsSchema = lazyZodSchema(() =>
  z.object({ clientInstanceId: ClientInstanceIdSchema.optional() }).strict()
)

/** Other desktop installations with a declared control socket open on this server right now. */
export const WhaledPeerDesktopsResultSchema = lazyZodSchema(() =>
  z.object({
    peers: z.array(z.object({ name: z.string() }))
  })
)

export type WhaledPeerDesktopsResult = z.infer<typeof WhaledPeerDesktopsResultSchema>
