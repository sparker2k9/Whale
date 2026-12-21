import { join } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

export function whaleYamlPath(repoPath: string): string {
  return windowsFsPath(join(repoPath, 'whale.yaml'))
}
