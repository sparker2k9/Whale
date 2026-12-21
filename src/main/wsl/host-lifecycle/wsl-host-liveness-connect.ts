/** How the WSL host connector hands a connect to liveness. */
import type { WslWhaledConnection } from '../whaled/wsl-whaled-connection-types'
import type { WslWhaledConnectIntent } from '../whaled/wsl-whaled-connection-status'
import { whileBackgroundFenced } from '../whaled/wsl-whaled-connect-stop-fence'

/**
 * A no-boot connect holds a stop fence through its arm, so a terminate heard (or a wsl.exe it
 * killed) after the deploy refuses the arm's reads and watch too (E9). A user connect holds none.
 */
export function connectWslHostLiveness(
  liveness: {
    connect(distro: string, options: WslWhaledConnectIntent): Promise<WslWhaledConnection>
  },
  distro: string,
  options: WslWhaledConnectIntent,
  noBoot: boolean
): Promise<WslWhaledConnection> {
  return noBoot
    ? whileBackgroundFenced(distro, () => liveness.connect(distro, options))
    : liveness.connect(distro, options)
}
