import type { SkillInstallDestination } from '../../../shared/skills/installation/skill-install-contract'
import type { WhaleRuntimeService } from '../../runtime/whale-runtime'

export async function classifySkillCloudInstallTarget(
  runtime: WhaleRuntimeService,
  input: { environmentId?: string; destination: SkillInstallDestination }
): Promise<'local' | 'remote'> {
  return input.environmentId || (await runtime.skillInstallDestinationUsesSsh(input.destination))
    ? 'remote'
    : 'local'
}
