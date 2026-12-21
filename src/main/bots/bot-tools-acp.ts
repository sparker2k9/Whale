// An ACP agent's bot tools reach it as the `mcpServers` of the session it opens or reopens, sent over
// stdin, so they need no folder trust or config file, and a session started anywhere else never sees them.
import type { McpServer } from '../acp/generated/acp-protocol.generated'
import { acpMcpServer, withAbsoluteMcpCommands } from '../acp/launch/acp-mcp-server'
import { wrapAntigravityAcpMcpServers } from '../antigravity/antigravity-acp-mcp-servers'
import type { SessionMcpTools } from '../mcp-servers/session-mcp-tools'
import { mcpServerSetKey } from '../mcp-servers/mcp-server-set-key'

export function acpBotMcpServers(tools: SessionMcpTools): McpServer[] {
  return tools.servers.map(acpMcpServer)
}

/** A launch's servers: Whale's (none when its tools are off) beside the agent's own, Whale's winning
 *  a shared name. `toolsKey` keys only Whale's; none when the agent's own couldn't be read (`ownRead`
 *  false: their names decide which of Whale's it gets), so no launch compares an unknown set. */
export async function acpLaunchServers(
  tools: SessionMcpTools,
  own: readonly McpServer[],
  toolsOff: unknown,
  ownRead: boolean,
  launchContext?: {
    agent: string
    dataDirectory: string
    /** `AcpLaunchSpec.absoluteMcpCommands`: the child environment and session folder each stdio
     *  command is resolved from. */
    absoluteCommandsIn?: { env: Readonly<Record<string, string>>; cwd: string }
  }
): Promise<{ mcpServers: McpServer[]; whaleMcpServerNames: string[]; toolsKey?: string }> {
  const rawWhale = toolsOff ? [] : acpBotMcpServers(tools)
  const whale = launchContext
    ? await wrapAntigravityAcpMcpServers(
        launchContext.agent,
        rawWhale,
        launchContext.dataDirectory,
        {
          botId: tools.botId
        }
      )
    : rawWhale
  const whaleNames = new Set(rawWhale.map((bot) => bot.name))
  const ownKept = own.filter((one) => !whaleNames.has(one.name))
  const absolute = launchContext?.absoluteCommandsIn
  const deliveredWhale = absolute
    ? await withAbsoluteMcpCommands(whale, absolute.env, absolute.cwd)
    : whale
  const deliveredOwn = absolute
    ? await withAbsoluteMcpCommands(ownKept, absolute.env, absolute.cwd)
    : ownKept
  const mcpServers = [...deliveredWhale, ...deliveredOwn]
  // The names as stored, so a PATH change alone never reads as different tools.
  return {
    mcpServers,
    whaleMcpServerNames: deliveredWhale.map((server) => server.name),
    ...(ownRead ? { toolsKey: await mcpServerSetKey(whale) } : {})
  }
}
