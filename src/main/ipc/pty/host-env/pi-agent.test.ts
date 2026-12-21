import { describe, expect, it } from 'vitest'
import { getInheritedAgentSessionStampEnvKeysToDelete } from './pi-agent'

const EXPECTED_HOST_CREDENTIAL_KEYS = [
  'WHALE_AZURE_DEVOPS_TOKEN',
  'WHALE_AZURE_DEVOPS_PAT',
  'WHALE_AZURE_DEVOPS_ACCESS_TOKEN',
  'WHALE_GITEA_TOKEN',
  'WHALE_BITBUCKET_ACCESS_TOKEN',
  'WHALE_BITBUCKET_API_TOKEN'
] as const

describe('getInheritedAgentSessionStampEnvKeysToDelete', () => {
  it('includes all Whale host credential keys unless overridden in spawnEnv', () => {
    const defaultDeletions = getInheritedAgentSessionStampEnvKeysToDelete(undefined)
    for (const key of EXPECTED_HOST_CREDENTIAL_KEYS) {
      expect(defaultDeletions).toContain(key)
    }

    const withOverride = getInheritedAgentSessionStampEnvKeysToDelete({
      WHALE_AZURE_DEVOPS_TOKEN: 'explicit-value'
    })
    expect(withOverride).not.toContain('WHALE_AZURE_DEVOPS_TOKEN')
    expect(withOverride).toContain('WHALE_AZURE_DEVOPS_PAT')
    expect(withOverride).toContain('WHALE_GITEA_TOKEN')
  })
})
