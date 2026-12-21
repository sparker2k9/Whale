import { describe, expect, it } from 'vitest'
import { prepareMcpCommandLaunch } from './mcp-command-launch'

describe('prepareMcpCommandLaunch WHALE_USER_DATA_PATH boundary', () => {
  it('preserves WHALE_USER_DATA_PATH only for opted-in structured-session launches', () => {
    const server = { command: process.execPath, args: ['server.js'], env: {} }
    const sealedBase = {
      WHALE_STRUCTURED_SESSION: '1',
      WHALE_AGENT_SESSION_ID: 'chat-1',
      WHALE_USER_DATA_PATH: '/custom/whale-profile',
      ELECTRON_RUN_AS_NODE: '1',
      WHALE_MCP_STDIO_TARGET: '{"command":"node"}'
    }

    const bridged = prepareMcpCommandLaunch(server, process.cwd(), {
      platform: 'linux',
      baseEnv: sealedBase,
      preserveUserDataPath: true
    })
    expect(bridged.env.WHALE_USER_DATA_PATH).toBe('/custom/whale-profile')
    expect(bridged.env.WHALE_AGENT_SESSION_ID).toBe('chat-1')
    expect(bridged.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(bridged.env.WHALE_MCP_STDIO_TARGET).toBeUndefined()

    // Default callers (whale mcp connect / exec) and non-structured shells still strip it.
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), { platform: 'linux', baseEnv: sealedBase }).env
        .WHALE_USER_DATA_PATH
    ).toBeUndefined()
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), {
        platform: 'linux',
        baseEnv: { WHALE_USER_DATA_PATH: '/custom/whale-profile', WHALE_STRUCTURED_SESSION: '' },
        preserveUserDataPath: true
      }).env.WHALE_USER_DATA_PATH
    ).toBeUndefined()
  })

  it('matches structured marker and WHALE_USER_DATA_PATH case-insensitively on Windows', () => {
    const server = { command: 'C:\\node\\node.exe', args: ['server.js'], env: {} }
    const winBase = {
      whale_structured_session: '1',
      whale_user_data_path: 'C:\\Users\\alice\\AppData\\Roaming\\whale-dev',
      whale_mcp_stdio_target_0: 'chunk'
    }

    const kept = prepareMcpCommandLaunch(server, 'C:\\work', {
      platform: 'win32',
      baseEnv: winBase,
      preserveUserDataPath: true
    })
    expect(kept.env.whale_user_data_path).toBe('C:\\Users\\alice\\AppData\\Roaming\\whale-dev')
    expect(kept.env.whale_mcp_stdio_target_0).toBeUndefined()

    const overridden = prepareMcpCommandLaunch(
      { ...server, env: { WHALE_USER_DATA_PATH: 'C:\\explicit\\profile' } },
      'C:\\work',
      { platform: 'win32', baseEnv: winBase, preserveUserDataPath: true }
    )
    expect(overridden.env.WHALE_USER_DATA_PATH).toBe('C:\\explicit\\profile')
    expect(overridden.env.whale_user_data_path).toBeUndefined()
  })
})
