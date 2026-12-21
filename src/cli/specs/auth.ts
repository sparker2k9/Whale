import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

// Separate from `whale account` (agent accounts): this is the host's own Whale account.
export const AUTH_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['auth', 'login'],
    summary: "Sign this host's Whale in to your Whale account",
    usage: 'whale auth login [--org <id|name>] [--switch] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'org', 'switch'],
    notes: [
      'Prints a link to open in any browser, and a code. Sign in there, check the page shows the same code, and approve; nothing is pasted back.',
      'The running Whale on this host keeps the sign-in; this command never writes it. Start Whale on this host first.',
      '--switch replaces an account that is already signed in. --org picks the organization when you belong to more than one.'
    ],
    examples: ['whale auth login', 'whale auth login --org Acme', 'whale auth login --switch']
  },
  {
    path: ['auth', 'status'],
    summary: "Show which Whale account this host's Whale is signed in to",
    usage: 'whale auth status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Exits 0 when signed in and 1 otherwise.'],
    examples: ['whale auth status']
  },
  {
    path: ['auth', 'logout'],
    summary: "Sign this host's Whale out of its Whale account",
    usage: 'whale auth logout [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['whale auth logout']
  }
]
