import type { WhaleRuntimeService } from '../../whale-runtime'

export const availableRevealWorkspace: WhaleRuntimeService['prepareStructuredAgentSessionRevealWorkspace'] =
  async () => ({
    current: () => true,
    check: () => {},
    release: Object.assign(() => {}, { isCurrent: () => true })
  })
