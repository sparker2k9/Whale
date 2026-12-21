import { WHALE_AGENT_SESSION_ID_ENV } from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { CLAUDE_HOOK_PLUGIN_DIR_ENV } from '../../../../shared/agent-hook-listener/providers/claude/claude-hook-plugin'
import { WHALE_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import {
  WHALE_SCRUB_SAFE_LAUNCH_ENV,
  WHALE_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export const AGENT_HOOK_RUNTIME_ENV_KEYS = [
  'WHALE_AGENT_HOOK_PORT',
  'WHALE_AGENT_HOOK_TOKEN',
  'WHALE_AGENT_HOOK_ENV',
  'WHALE_AGENT_HOOK_VERSION',
  'WHALE_AGENT_HOOK_TRANSPORT',
  'WHALE_AGENT_HOOK_ENDPOINT',
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  // Remove the reverted inherited path still present in older PTYs (#2778).
  'WHALE_CLAUDE_AGENT_STATUS_SETTINGS'
] as const

export const AGENT_PANE_HOOK_ENV_KEYS = [
  'WHALE_PANE_KEY',
  'WHALE_TAB_ID',
  'WHALE_WORKTREE_ID',
  'WHALE_AGENT_LAUNCH_TOKEN',
  WHALE_SCRUB_SAFE_PANE_ENV,
  WHALE_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS
] as const

// Inherited structured-session IDs would make every pane claim the parent orchestration caller.
export const WHALE_AGENT_SESSION_CALLER_ENV_KEYS = [
  WHALE_AGENT_SESSION_ID_ENV,
  WHALE_STRUCTURED_SESSION_ENV
] as const
