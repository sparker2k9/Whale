import type * as core from './runtime-environment-managed-whaled-operations'
import { submitEnvironmentStoreCommand } from './runtime-environment-store-worker-client'

export async function addManagedWhaledEnvironment(
  ...args: Parameters<typeof core.addManagedWhaledEnvironment>
): Promise<ReturnType<typeof core.addManagedWhaledEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'addManagedWhaledEnvironment',
    args
  })
  if (reply.operation !== 'addManagedWhaledEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function removeManagedWhaledEnvironment(
  ...args: Parameters<typeof core.removeManagedWhaledEnvironment>
): Promise<ReturnType<typeof core.removeManagedWhaledEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'removeManagedWhaledEnvironment',
    args
  })
  if (reply.operation !== 'removeManagedWhaledEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function refreshManagedWhaledPairing(
  ...args: Parameters<typeof core.refreshManagedWhaledPairing>
): Promise<ReturnType<typeof core.refreshManagedWhaledPairing>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'refreshManagedWhaledPairing',
    args
  })
  if (reply.operation !== 'refreshManagedWhaledPairing') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function moveManagedWhaledLocalPort(
  ...args: Parameters<typeof core.moveManagedWhaledLocalPort>
): Promise<ReturnType<typeof core.moveManagedWhaledLocalPort>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'moveManagedWhaledLocalPort',
    args
  })
  if (reply.operation !== 'moveManagedWhaledLocalPort') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function recordManagedWhaledMigration(
  ...args: Parameters<typeof core.recordManagedWhaledMigration>
): Promise<ReturnType<typeof core.recordManagedWhaledMigration>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'recordManagedWhaledMigration',
    args
  })
  if (reply.operation !== 'recordManagedWhaledMigration') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}
