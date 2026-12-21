/** Managed launches alone enable idle exit and name the activation fence that keeps updates/rollbacks alive.
 * Dependency-free so the whaled launcher can read it. */
export const WHALED_MANAGED_ACTIVATION_ROOT_ENV = 'WHALE_WHALED_MANAGED_ACTIVATION_ROOT'

/** Host login env naming a machine's own managed-server data on a shared home; clones copy /etc/machine-id. */
export const WHALE_MACHINE_NAME_ENV = 'WHALE_MACHINE_NAME'
