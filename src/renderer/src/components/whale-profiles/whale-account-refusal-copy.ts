// @protected-copy scope=file
import type { Translate } from '@/i18n/use-translate'
import { HOST_COPY } from '../../../../shared/host-copy/host-copy'

/** An Whale account sign-in failure in the UI language; null for any other code or a
 *  message missing its parameters, so the caller shows the host's English. */
export function whaleAccountRefusalText(
  code: string,
  t: Translate,
  params?: Record<string, string>
): string | null {
  switch (code) {
    case 'whaleAccountCertificateFailed':
      return typeof params?.code === 'string'
        ? t('hostCopy.whaleAccountCertificateFailed', HOST_COPY.whaleAccountCertificateFailed, {
            code: params.code
          })
        : null
    case 'whaleAccountOrgPolicyInvalid':
      return typeof params?.error === 'string'
        ? t('hostCopy.whaleAccountOrgPolicyInvalid', HOST_COPY.whaleAccountOrgPolicyInvalid, {
            error: params.error
          })
        : null
    case 'whaleAccountOrgNotApproved':
      return t('hostCopy.whaleAccountOrgNotApproved', HOST_COPY.whaleAccountOrgNotApproved)
    default:
      return null
  }
}
