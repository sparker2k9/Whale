// Rolldown loads a shared chunk's dependencies (thousands of modules) before an entry's first import
// runs, so the built Electron host entries drop inherited Whale identity from their banner instead.
import type { Plugin } from 'vite'
import {
  AGENT_TEAMS_TEAM_ID_ENV,
  INHERITED_WHALE_IDENTITY_ENV_KEYS,
  INHERITED_WHALE_TEAM_ENV_KEYS
} from '../../src/main/ipc/pty/host-env/inherited-whale-identity-env'

/** Built entries that start children: the desktop/serve main and the terminal daemon. */
export const HOST_ENTRY_FILE_NAMES: ReadonlySet<string> = new Set([
  'index.js',
  'daemon-entry.js',
  'daemon-relay-entry.js'
])

const MARKER = '/* whale: drop inherited identity */'

/** Same drop as dropInheritedWhaleIdentityEnv, as the first statement of a built host entry. */
export function createInheritedWhaleIdentityDropBanner(fileName = 'index.js'): string {
  const relayOptOut =
    fileName === 'daemon-relay-entry.js' ? " || env.WHALE_RELAY_ENTRY_NO_AUTOSTART === '1'" : ''
  const skipLoadCheck =
    fileName === 'index.js'
      ? ''
      : `\n  if (env.VITEST || env.WHALE_DAEMON_ENTRY_LOAD_CHECK${relayOptOut}) return`
  return `${MARKER}
;(() => {
  const env = process.env${skipLoadCheck}
  if (env[${JSON.stringify(AGENT_TEAMS_TEAM_ID_ENV)}]) {
    for (const key of ${JSON.stringify(INHERITED_WHALE_TEAM_ENV_KEYS)}) delete env[key]
  }
  for (const key of ${JSON.stringify(INHERITED_WHALE_IDENTITY_ENV_KEYS)}) delete env[key]
})();
`
}

/** Whether the drop is the first code `code` runs: only a hashbang or "use strict" may precede it. */
export function runsInheritedWhaleIdentityDropFirst(code: string): boolean {
  const head = code.replace(/^#![^\n]*\n/, '').replace(/^\s*(["'])use strict\1;?\s*/, '')
  return head.startsWith(MARKER)
}

/** Fails the build when a host entry would run anything before the drop. */
export function createInheritedWhaleIdentityFirstGuardPlugin(): Plugin {
  return {
    name: 'whale-inherited-identity-first-guard',
    generateBundle(_options, bundle) {
      for (const fileName of HOST_ENTRY_FILE_NAMES) {
        const chunk = bundle[fileName]
        if (chunk?.type === 'chunk' && !runsInheritedWhaleIdentityDropFirst(chunk.code)) {
          throw new Error(`${fileName} must drop inherited Whale identity env before anything else`)
        }
      }
    }
  }
}
