import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const AGENT_HOOK_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'hooks', 'prepare-codex'],
    summary: "Prepare a WSL pane's Whale-managed Codex home before a shell launch",
    usage: 'whale agent hooks prepare-codex',
    allowedFlags: [...LOCAL_COMMAND_FLAGS]
  },
  {
    path: ['agent', 'hooks', 'status'],
    summary: 'Show whether Whale-managed agent status hooks are enabled locally and on SSH hosts',
    usage: 'whale agent hooks status [--environment <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: [
      'whale agent hooks status',
      'whale agent hooks status --environment my-ssh-host',
      'whale agent hooks status --json'
    ]
  },
  {
    path: ['agent', 'hooks', 'off'],
    summary: 'Disable Whale-managed agent status hooks and remove local hook entries',
    usage: 'whale agent hooks off [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['whale agent hooks off']
  },
  {
    path: ['agent', 'hooks', 'on'],
    summary: 'Enable Whale-managed agent status hooks',
    usage: 'whale agent hooks on [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['whale agent hooks on']
  }
]
