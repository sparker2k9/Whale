// Clear the launching terminal’s inherited Whale identity so test branches depend on fixture env, not which agent launched runner.
// Clear the launching terminal's identity too: macOS /etc/zshrc and /etc/bashrc source /etc/{zsh,bash}rc_$TERM_PROGRAM.
for (const name of [
  'WHALE_AGENT_SESSION_ID',
  'WHALE_STRUCTURED_SESSION',
  'WHALE_WORKTREE_ID',
  'WHALE_WORKSPACE_ID',
  'WHALE_RUNTIME_SOURCE_ID',
  'WHALE_RUNTIME_SOURCE_INCARNATION',
  'WHALE_RUNTIME_SOURCE_PROFILE_PATH',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID'
]) {
  delete process.env[name]
}
