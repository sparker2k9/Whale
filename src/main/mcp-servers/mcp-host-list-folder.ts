import { join } from 'node:path'
import { getProfileUserDataPath } from '../whale-profiles/profile-storage-paths'

/** `<userData>/mcp-servers`; the host's MCP list is `.whale/bot-tools.json` inside, as in a bot's home. */
export const mcpHostListFolder = (): string => join(getProfileUserDataPath(), 'mcp-servers')
