import { existsSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * One-time carry-forward from the previous brand's install: adopt its profile data instead of
 * starting empty. Only renames when the Whale target does not exist yet, so it never overwrites
 * newer data, and a failure is non-fatal (the app just starts with defaults).
 */
export function migrateLegacyProfileRoots(appDataPath: string): void {
  const home = homedir()
  const legacy: readonly (readonly [string, string])[] = [
    [join(home, '.orca'), join(home, '.whale')],
    ...(process.platform === 'darwin'
      ? [
          [
            join(home, 'Library', 'Application Support', 'Orca'),
            join(home, 'Library', 'Application Support', 'Whale')
          ] as const
        ]
      : []),
    [join(appDataPath, 'Orca'), join(appDataPath, 'Whale')]
  ]
  for (const [source, target] of legacy) {
    try {
      if (existsSync(source) && !existsSync(target)) {
        renameSync(source, target)
      }
    } catch (error) {
      console.error('[startup] Legacy profile migration skipped:', error)
    }
  }
}
