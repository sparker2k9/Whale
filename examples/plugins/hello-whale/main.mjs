// Sample plugin runs in a lazily forked plain-Node worker; its default export receives commands, events and capability-gated host API.
export default function activate(whale) {
  whale.commands.register('hello-ping', async () => {
    const stored = await whale.host.call('storage.get', { key: 'pings' })
    const count = (typeof stored?.value === 'number' ? stored.value : 0) + 1
    await whale.host.call('storage.set', { key: 'pings', value: count })
    // A string result is shown as-is in Whale; objects are shown as JSON.
    return count === 1 ? 'Pong! First ping.' : `Pong! ${count} pings so far.`
  })

  whale.events.on('workspace.created', async (payload) => {
    whale.log(`${payload.kind} created: ${payload.workspaceId} at ${payload.path}`)
    await whale.host.call('notifications.show', {
      title: 'Workspace created',
      body: payload.path
    })
  })

  whale.events.on('agent.status.changed', (payload) => {
    whale.log(`agent status: ${payload.state} in ${payload.workspaceId ?? 'unknown workspace'}`)
  })
}
