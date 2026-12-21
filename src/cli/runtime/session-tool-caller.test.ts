import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { adoptSessionToolCaller } from './session-tool-caller'

// A shared tool process keeps the identity of whichever chat started it.
const inherited = () => ({
  WHALE_AGENT_SESSION_TOOL_TOKEN: 'token-b',
  WHALE_AGENT_SESSION_ID: 'chat-a',
  WHALE_TERMINAL_HANDLE: 'term_a',
  WHALE_BOT_TOOLS_TOKEN: 'bot-a-secret'
})

describe('adoptSessionToolCaller', () => {
  it("takes the host's identity for the token, never the inherited one", async () => {
    const env: NodeJS.ProcessEnv = inherited()
    await adoptSessionToolCaller(env, async (token) =>
      token === 'token-b' ? { env: { WHALE_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
    )
    expect(env).toEqual({
      WHALE_AGENT_SESSION_TOOL_TOKEN: 'token-b',
      WHALE_AGENT_SESSION_ID: 'chat-b'
    })
  })

  it('runs nothing when the host names no one or cannot answer', async () => {
    for (const answer of [
      async () => ({ env: null }),
      async () => {
        throw new Error('runtime_unavailable')
      }
    ]) {
      const env: NodeJS.ProcessEnv = inherited()
      await expect(adoptSessionToolCaller(env, answer)).rejects.toThrow(/ran nothing/)
      expect(env).toEqual({ WHALE_AGENT_SESSION_TOOL_TOKEN: 'token-b' })
    }
  })

  it("refuses a bot's tool whose token never arrived, and only a bot's", async () => {
    const home = await mkdtemp(join(tmpdir(), 'whale-tool-caller-'))
    try {
      await mkdir(join(home, 'whale-sessions'))
      await writeFile(
        join(home, 'whale-sessions', 'local-bot.json'),
        JSON.stringify({ whaleBot: '1' })
      )
      await writeFile(join(home, 'whale-sessions', 'local-chat.json'), JSON.stringify({}))
      const noTrade = async () => {
        throw new Error('no token to trade')
      }
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-bot' }, noTrade)
      ).rejects.toThrow(/ran nothing/)
      // A delegated subagent's tool runs under its own session id, beside its chat's.
      await expect(
        adoptSessionToolCaller(
          { HERMES_HOME: home, HERMES_SESSION_ID: 'child', HERMES_SESSION_CHAT_ID: 'local-bot' },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-chat' }, noTrade)
      ).resolves.toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('applies CLI routing env from the matching session file before trading the token', async () => {
    const home = await mkdtemp(join(tmpdir(), 'whale-tool-caller-'))
    try {
      await mkdir(join(home, 'whale-sessions'))
      await writeFile(
        join(home, 'whale-sessions', 'local-b.json'),
        JSON.stringify({
          WHALE_AGENT_SESSION_TOOL_TOKEN: 'token-b',
          WHALE_USER_DATA_PATH: '/whale-b',
          WHALE_STRUCTURED_SESSION: '1',
          WHALE_ENVIRONMENT: '',
          WHALE_PAIRING_CODE: null,
          WHALE_RUNTIME_SOURCE_ID: 'src-b',
          WHALE_RUNTIME_SOURCE_INCARNATION: 'inc-b',
          WHALE_RUNTIME_SOURCE_PROFILE_PATH: '/whale-b',
          UNRELATED_KEY: 'ignored'
        })
      )
      const env: NodeJS.ProcessEnv = {
        ...inherited(),
        HERMES_HOME: home,
        HERMES_SESSION_ID: 'local-b',
        WHALE_USER_DATA_PATH: '/stale-gateway',
        WHALE_ENVIRONMENT: 'stale-remote',
        WHALE_PAIRING_CODE: 'stale-pair',
        WHALE_RUNTIME_SOURCE_ID: 'stale-src'
      }
      let seenDuringTrade: Record<string, string | undefined> | undefined
      await adoptSessionToolCaller(env, async (token) => {
        seenDuringTrade = {
          WHALE_USER_DATA_PATH: env.WHALE_USER_DATA_PATH,
          WHALE_ENVIRONMENT: env.WHALE_ENVIRONMENT,
          WHALE_PAIRING_CODE: env.WHALE_PAIRING_CODE,
          WHALE_RUNTIME_SOURCE_ID: env.WHALE_RUNTIME_SOURCE_ID,
          WHALE_AGENT_SESSION_ID: env.WHALE_AGENT_SESSION_ID
        }
        return token === 'token-b' ? { env: { WHALE_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
      })
      expect(seenDuringTrade).toEqual({
        WHALE_USER_DATA_PATH: '/whale-b',
        WHALE_ENVIRONMENT: '',
        WHALE_PAIRING_CODE: undefined,
        WHALE_RUNTIME_SOURCE_ID: 'src-b',
        WHALE_AGENT_SESSION_ID: undefined
      })
      expect(env).toMatchObject({
        WHALE_AGENT_SESSION_TOOL_TOKEN: 'token-b',
        WHALE_AGENT_SESSION_ID: 'chat-b',
        WHALE_USER_DATA_PATH: '/whale-b',
        WHALE_STRUCTURED_SESSION: '1',
        WHALE_ENVIRONMENT: '',
        WHALE_RUNTIME_SOURCE_ID: 'src-b',
        WHALE_RUNTIME_SOURCE_INCARNATION: 'inc-b',
        WHALE_RUNTIME_SOURCE_PROFILE_PATH: '/whale-b'
      })
      expect(env.WHALE_PAIRING_CODE).toBeUndefined()
      expect(env.UNRELATED_KEY).toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('adopts Antigravity file tokens only under WHALE_SHARED_TOOL_PROCESS_PROVIDER=antigravity and fails closed on missing or unreadable files', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'whale-agy-caller-'))
    const lockedFile = join(appDataDir, 'whale-sessions', 'conv-sandboxed.json')
    try {
      await mkdir(join(appDataDir, 'whale-sessions'))
      await writeFile(
        join(appDataDir, 'whale-sessions', 'conv-1.json'),
        JSON.stringify({
          WHALE_AGENT_SESSION_TOOL_TOKEN: 'agy-token-1',
          WHALE_USER_DATA_PATH: '/whale-agy',
          WHALE_STRUCTURED_SESSION: '1'
        })
      )
      await writeFile(
        join(appDataDir, 'whale-sessions', 'conv-bot-closed.json'),
        JSON.stringify({ whaleBot: '1' })
      )
      await writeFile(lockedFile, JSON.stringify({ WHALE_AGENT_SESSION_TOOL_TOKEN: 'locked' }))

      // Inside a shared Antigravity server: reads token from file and trades it.
      const sharedEnv: NodeJS.ProcessEnv = {
        WHALE_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        WHALE_STRUCTURED_SESSION: '1',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-1',
        WHALE_AGENT_SESSION_ID: 'stale-other-chat'
      }
      await adoptSessionToolCaller(sharedEnv, async (token) =>
        token === 'agy-token-1' ? { env: { WHALE_AGENT_SESSION_ID: 'agy-chat-1' } } : { env: null }
      )
      expect(sharedEnv.WHALE_AGENT_SESSION_ID).toBe('agy-chat-1')
      expect(sharedEnv.WHALE_USER_DATA_PATH).toBe('/whale-agy')

      // Standalone terminal or nested non-Antigravity structured session ignores Antigravity's file.
      for (const extra of [{}, { WHALE_STRUCTURED_SESSION: '1' }]) {
        const env: NodeJS.ProcessEnv = {
          ...extra,
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          ANTIGRAVITY_CONVERSATION_ID: 'conv-1'
        }
        let traded = false
        await adoptSessionToolCaller(env, async () => {
          traded = true
          return { env: null }
        })
        expect(traded).toBe(false)
      }

      // Under WHALE_SHARED_TOOL_PROCESS_PROVIDER=antigravity: missing id, absent file, and closed-bot
      // sentinel ALL fail closed (never falling through as CLI owner).
      const noTrade = async () => ({ env: null })
      await expect(
        adoptSessionToolCaller(
          {
            WHALE_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            WHALE_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-absent'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            WHALE_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-bot-closed'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)

      // Simulating macOS Seatbelt sandbox blocking reads (EACCES): must fail closed, never become owner.
      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        await chmod(lockedFile, 0o000)
        await expect(
          adoptSessionToolCaller(
            {
              WHALE_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
              ANTIGRAVITY_APP_DATA_DIR: appDataDir,
              ANTIGRAVITY_CONVERSATION_ID: 'conv-sandboxed'
            },
            noTrade
          )
        ).rejects.toThrow(/BypassSandbox: true/)
      }
    } finally {
      await chmod(lockedFile, 0o600).catch(() => undefined)
      await rm(appDataDir, { recursive: true, force: true })
    }
  })

  it('preserves WHALE_CLI_COMMAND under the packaged Windows launcher even when published as a path or null', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'whale-win-launcher-'))
    try {
      await mkdir(join(appDataDir, 'whale-sessions'))
      for (const [id, publishedCommand] of [
        [
          'conv-path',
          'C:\\Users\\alice\\AppData\\Local\\Programs\\whale\\resources\\bin\\whale.exe'
        ],
        ['conv-null', null]
      ] as const) {
        await writeFile(
          join(appDataDir, 'whale-sessions', `${id}.json`),
          JSON.stringify({
            WHALE_AGENT_SESSION_TOOL_TOKEN: `tok-${id}`,
            WHALE_USER_DATA_PATH: '/whale-win',
            WHALE_CLI_COMMAND: publishedCommand
          })
        )
        const env: NodeJS.ProcessEnv = {
          WHALE_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          ANTIGRAVITY_CONVERSATION_ID: id,
          WHALE_WINDOWS_PACKAGED_CLI_LAUNCHER: '1',
          WHALE_CLI_COMMAND: 'whale'
        }
        await adoptSessionToolCaller(env, async () => ({ env: { WHALE_AGENT_SESSION_ID: id } }))
        expect(env.WHALE_CLI_COMMAND).toBe('whale')
        expect(env.WHALE_USER_DATA_PATH).toBe('/whale-win')
      }
    } finally {
      await rm(appDataDir, { recursive: true, force: true })
    }
  })
})
