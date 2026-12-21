import { stripCredentialsFromMessage } from '../../git/remotes/git-remote-error'
import type { WhaleVmRecipe } from '../../workspace-setup/whale-yaml-hook-types'

export function getProvisionedRootRecipeRepoUrl(
  checkoutMode: WhaleVmRecipe['checkoutMode'],
  remoteUrl: string | undefined
): string | undefined {
  if (checkoutMode !== 'provisioned-root' || !remoteUrl) {
    return undefined
  }
  return stripCredentialsFromMessage(remoteUrl)
}
