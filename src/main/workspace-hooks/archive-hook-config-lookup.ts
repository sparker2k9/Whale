import type { Stats } from 'node:fs'
import { stat } from 'node:fs/promises'
import { readNodeFileWithinLimit } from '../../shared/file-content/node-bounded-file-reader'
import { resolveHookCommandSourcePolicy } from '../../shared/workspace-setup/hooks/hook-command-source-policy'
import type { WorkspaceHookOwner } from '../../shared/workspace-setup/hooks/workspace-hook-owner'
import { parseWhaleYaml } from '../../shared/workspace-setup/whale-yaml'
import { MAX_WHALE_YAML_BYTES } from '../../shared/workspace-setup/whale-yaml-file-limit'
import type { WhaleHooks } from '../../shared/workspace-setup/whale-yaml-hook-types'
import { getEffectiveHooksFromConfig } from './effective-hook-config'
import { whaleYamlPath } from './whale-yaml-path'

const MAX_CACHED_WHALE_YAML_ENTRIES = 128

const cachedWhaleYamlHooks = new Map<string, { fingerprint: string; hooks: WhaleHooks | null }>()
const inFlightWhaleYamlLoads = new Map<string, Promise<WhaleHooks | null>>()

const statFingerprint = (s: Stats): string => `${s.mtimeMs}:${s.ctimeMs}:${s.size}:${s.ino}`

function rememberWhaleYamlHooks(path: string, fingerprint: string, hooks: WhaleHooks | null): void {
  cachedWhaleYamlHooks.delete(path)
  cachedWhaleYamlHooks.set(path, { fingerprint, hooks })
  if (cachedWhaleYamlHooks.size > MAX_CACHED_WHALE_YAML_ENTRIES) {
    const oldest = cachedWhaleYamlHooks.keys().next().value
    if (oldest !== undefined) {
      cachedWhaleYamlHooks.delete(oldest)
    }
  }
}

export async function loadHooksAsync(repoPath: string): Promise<WhaleHooks | null> {
  const yamlPath = whaleYamlPath(repoPath)
  let fileStats: Stats
  try {
    fileStats = await stat(yamlPath)
  } catch {
    cachedWhaleYamlHooks.delete(yamlPath)
    return null
  }
  if (!fileStats.isFile() || fileStats.size > MAX_WHALE_YAML_BYTES) {
    cachedWhaleYamlHooks.delete(yamlPath)
    return null
  }
  const fingerprint = statFingerprint(fileStats)
  const cached = cachedWhaleYamlHooks.get(yamlPath)
  if (cached?.fingerprint === fingerprint) {
    rememberWhaleYamlHooks(yamlPath, cached.fingerprint, cached.hooks)
    return cached.hooks
  }
  // Key pending loads by path + stat fingerprint so edits during an in-flight read never serve stale hooks.
  const loadKey = `${yamlPath}\0${fingerprint}`
  const pending = inFlightWhaleYamlLoads.get(loadKey)
  if (pending) {
    return pending
  }
  const load = readNodeFileWithinLimit(yamlPath, MAX_WHALE_YAML_BYTES, { regularFileOnly: true })
    .then(({ buffer, stats: readStats }) => {
      const hooks = parseWhaleYaml(buffer.toString('utf-8'))
      rememberWhaleYamlHooks(yamlPath, statFingerprint(readStats), hooks)
      return hooks
    })
    .catch(() => {
      cachedWhaleYamlHooks.delete(yamlPath)
      return null
    })
    .finally(() => {
      if (inFlightWhaleYamlLoads.get(loadKey) === load) {
        inFlightWhaleYamlLoads.delete(loadKey)
      }
    })
  inFlightWhaleYamlLoads.set(loadKey, load)
  return load
}

export async function hasEffectiveArchiveScriptAsync(
  repo: WorkspaceHookOwner,
  worktreePath?: string,
  options: { canReadFilesystem?: () => Promise<boolean> } = {}
): Promise<boolean> {
  const localArchive = repo.hookSettings?.scripts.archive?.trim()
  const policy = resolveHookCommandSourcePolicy(repo.hookSettings?.commandSourcePolicy, {
    hasLocalScript: Boolean(localArchive)
  })
  if (policy === 'local-only') {
    return Boolean(localArchive)
  }
  if (policy === 'run-both' && localArchive) {
    return true
  }
  if (options.canReadFilesystem && !(await options.canReadFilesystem())) {
    return false
  }
  const yamlHooks = await loadHooksAsync(worktreePath ?? repo.path)
  return Boolean(getEffectiveHooksFromConfig(repo, yamlHooks)?.scripts.archive)
}
