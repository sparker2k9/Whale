/** Whale's Claude status hooks as a plugin folder, for a Claude whose config folder Whale never hooked. */
export const CLAUDE_HOOK_PLUGIN_DIR_ENV = 'WHALE_CLAUDE_HOOK_PLUGIN_DIR'

export const CLAUDE_HOOK_PLUGIN_NAME = 'whale-status-hooks'

// Base64 of the fixed `$ProgressPreference='SilentlyContinue'; ` lead every Whale -EncodedCommand hook starts with.
const WHALE_ENCODED_HOOK_LEAD =
  'JABQAHIAbwBnAHIAZQBzAHMAUAByAGUAZgBlAHIAZQBuAGMAZQA9ACcAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAnADsA'

/** Matches any Whale-managed hook command in a settings file: script paths with either separator (JSON-escaped), the native .exe, encoded PowerShell. */
export const CLAUDE_MANAGED_HOOK_COMMAND_PATTERN = String.raw`\.whale.{1,2}agent-hooks|whale-agent-hook\.exe|-EncodedCommand ${WHALE_ENCODED_HOOK_LEAD}`
