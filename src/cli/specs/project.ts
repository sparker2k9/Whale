import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const PROJECT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['project', 'list'],
    summary: 'List durable projects known to Whale',
    usage: 'whale project list [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['whale project list', 'whale project list --json']
  },
  {
    path: ['project', 'setups'],
    summary: 'List project host setups',
    usage: 'whale project setups [--project <id>] [--host <host>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'project', 'host'],
    notes: [
      "Lists only the Whale that answers: a project set up only on a paired server is not listed until you ask that server. --environment <environment-id> returns everything that server lists, with its own machine's rows as hostId local; --host runtime:<environment-id> returns only those rows and leaves out the server's SSH targets. --environment local pins the read to this machine whatever WHALE_ENVIRONMENT or a pairing code selects.",
      'A setup means a project is available on a host at a concrete filesystem path.',
      '--host runtime:<environment-id> runs the command on that paired Whale server instead of filtering this runtime; unknown environment ids are rejected rather than answered with an empty list.',
      'Run `whale environment list` to see the environment ids that runtime:<environment-id> accepts. It matches ids only, never environment names.',
      "A routed --host runtime:<id> also lists that server's own local-stamped setups, because both spellings name the machine the command reached."
    ],
    examples: [
      'whale project setups',
      'whale project setups --project github:sparker2k9/Whale',
      'whale project setups --host local',
      'whale project setups --host runtime:03ef704c-b180-4b10-998d-e28fbd5de9a3'
    ]
  },
  {
    path: ['project', 'setup-existing-folder'],
    summary: 'Make a project available on a host by importing an existing folder',
    usage:
      'whale project setup-existing-folder --project <id> --host <host> --path <path> [--kind git|folder] [--display-name <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'project', 'host', 'path', 'kind', 'display-name'],
    notes: [
      'For remote runtimes, --path must be an absolute path on the remote server.',
      '--host takes local, ssh:<target-id>, runtime:<environment-id>, or the bare host name `whale host list` prints for any of them.',
      'SSH targets are set up through the desktop UI because the desktop client owns SSH connections.',
      "--project takes a project id or an existing project's name. A remote-backed Git folder's project id usually comes from its remote: github:owner/repo, github:<host>/owner/repo for GitHub Enterprise, or git:<host>/<path> for other remotes."
    ],
    examples: [
      'whale project setup-existing-folder --project github:sparker2k9/Whale --host local --path ~/whale',
      'whale project setup-existing-folder --project github:sparker2k9/Whale --host runtime:03ef704c-b180-4b10-998d-e28fbd5de9a3 --path /home/me/whale --kind git --json'
    ]
  },
  {
    path: ['project', 'setup-clone'],
    summary: 'Make a project available on a host by cloning a repository',
    usage:
      'whale project setup-clone --project <id> --host <host> --url <clone-url> --destination <path> [--folder-name <name>] [--display-name <name>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'project',
      'host',
      'url',
      'destination',
      'folder-name',
      'display-name'
    ],
    notes: [
      'For remote runtimes, --destination must be an absolute parent directory on the remote server.',
      '--folder-name sets the folder created inside --destination; it defaults to the repository name from the URL.',
      '--host takes local, ssh:<target-id>, runtime:<environment-id>, or the bare host name `whale host list` prints for any of them.',
      'SSH targets are cloned through the desktop UI because the desktop client owns SSH connections.'
    ],
    examples: [
      'whale project setup-clone --project github:sparker2k9/Whale --host local --url https://github.com/sparker2k9/Whale.git --destination ~/src',
      'whale project setup-clone --project github:sparker2k9/Whale --host runtime:03ef704c-b180-4b10-998d-e28fbd5de9a3 --url https://github.com/sparker2k9/Whale.git --destination /srv --json'
    ]
  },
  {
    path: ['project', 'setup-create'],
    summary: 'Create independent project host setup metadata',
    usage:
      'whale project setup-create --project <id> --host <host> [--setup-id <id>] [--path <path>] [--kind git|folder] [--display-name <name>] [--worktree-base-path <path>] [--git-username <name>] [--state ready|not-set-up|setting-up|error|unsupported] [--method imported-existing-folder|cloned|provisioned] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'project',
      'host',
      'setup-id',
      'path',
      'kind',
      'display-name',
      'worktree-base-path',
      'git-username',
      'state',
      'method'
    ],
    notes: [
      'Creates setup metadata without registering a repo compatibility record.',
      '--host takes local, ssh:<target-id>, runtime:<environment-id>, or the bare host name `whale host list` prints for any of them.',
      'Use setup-existing-folder when Whale should import and manage an actual checkout path now.'
    ],
    examples: [
      'whale project setup-create --project github:sparker2k9/Whale --host runtime:03ef704c-b180-4b10-998d-e28fbd5de9a3 --state setting-up --method provisioned --json'
    ]
  },
  {
    path: ['project', 'setup-update'],
    summary: 'Update project host setup metadata',
    usage:
      'whale project setup-update --setup <setup-id> [--host <host>] [--display-name <name>] [--path <path>] [--worktree-base-path <path>] [--git-username <name>] [--kind git|folder] [--state ready|not-set-up|setting-up|error|unsupported] [--method legacy-repo|imported-existing-folder|cloned|provisioned] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'setup',
      'host',
      'display-name',
      'path',
      'worktree-base-path',
      'git-username',
      'kind',
      'state',
      'method'
    ],
    notes: [
      'Repo-backed setups mirror safe fields onto the repo record.',
      '--host picks the setup when the project is set up on more than one host under the same setup id.',
      'Path and availability state changes are only supported for independent setup records.'
    ],
    examples: [
      'whale project setup-update --setup github:sparker2k9/Whale::gpu --display-name "GPU VM"',
      'whale project setup-update --setup github:sparker2k9/Whale::gpu --path /srv/whale --state ready --json'
    ]
  },
  {
    path: ['project', 'setup-delete'],
    destructive: true,
    summary: 'Remove a project host setup',
    usage: 'whale project setup-delete --setup <setup-id> [--host <host>] [--force] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'setup', 'host', 'force'],
    notes: [
      'Independent setups are removed directly.',
      'Repo-backed setups remove the registered repo compatibility record.',
      'Refuses while the project has open terminals or saved workspace details; --force removes it anyway.'
    ],
    examples: ['whale project setup-delete --setup github:sparker2k9/Whale::gpu --json']
  }
]
