import { describe, expect, it } from 'vitest'
import { stripInheritedAgentSessionEnv } from './parent-agent-session-env'

describe('stripInheritedAgentSessionEnv host credential boundary', () => {
  it('strips inherited Whale host integration tokens on POSIX and Windows (case-insensitively)', () => {
    const posixEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      WHALE_AZURE_DEVOPS_API_BASE_URL: 'https://tfs.example',
      WHALE_AZURE_DEVOPS_TOKEN: 'secret-1',
      WHALE_AZURE_DEVOPS_PAT: 'secret-2',
      WHALE_AZURE_DEVOPS_ACCESS_TOKEN: 'secret-3',
      WHALE_GITEA_TOKEN: 'secret-4',
      WHALE_BITBUCKET_ACCESS_TOKEN: 'secret-5',
      WHALE_BITBUCKET_API_TOKEN: 'secret-6'
    }
    stripInheritedAgentSessionEnv(posixEnv, { platform: 'linux' })
    expect(posixEnv).toEqual({
      PATH: '/usr/bin',
      WHALE_AZURE_DEVOPS_API_BASE_URL: 'https://tfs.example'
    })

    const winEnv: NodeJS.ProcessEnv = {
      PATH: 'C:\\Windows',
      whale_azure_devops_token: 'secret-1',
      Whale_Azure_Devops_Pat: 'secret-2',
      WHALE_AZURE_DEVOPS_ACCESS_TOKEN: 'secret-3',
      Whale_Gitea_Token: 'secret-4',
      whale_bitbucket_access_token: 'secret-5',
      whale_bitbucket_api_token: 'secret-6'
    }
    stripInheritedAgentSessionEnv(winEnv, { platform: 'win32' })
    expect(winEnv).toEqual({ PATH: 'C:\\Windows' })
  })

  it('preserves an explicit launchEnv override if deliberately provided', () => {
    const env: NodeJS.ProcessEnv = { WHALE_AZURE_DEVOPS_TOKEN: 'inherited-secret' }
    stripInheritedAgentSessionEnv(env, {
      platform: 'linux',
      launchEnv: { WHALE_AZURE_DEVOPS_TOKEN: 'explicit-value' }
    })
    expect(env).toEqual({ WHALE_AZURE_DEVOPS_TOKEN: 'explicit-value' })
  })
})
