import type { OauthLoopbackOutcome } from '../../shared/oauth-loopback-ipc'
import { translateMain } from '../i18n/main-i18n'
import { whaleCallbackOutcome } from '../whale-profiles/cloud-auth/profile-cloud-callback-page'

export const oauthLoopbackOutcomeHtml = ({ ok, heading, line }: OauthLoopbackOutcome): string =>
  whaleCallbackOutcome({
    ok,
    heading:
      heading ??
      (ok
        ? translateMain('bots.toolApp.signedIn', 'Signed in')
        : translateMain('auth.callback.couldNotSignIn', 'Couldn’t sign in')),
    line:
      line ??
      (ok
        ? translateMain(
            'auth.callback.closeTabReturnWhale',
            'You can close this tab and return to Whale.'
          )
        : translateMain('auth.callback.returnAndTryAgain', 'Return to Whale and try again.'))
  })

export const oauthLoopbackHoldPendingHtml = (): string =>
  whaleCallbackOutcome({
    ok: null,
    heading: translateMain('auth.callback.finishingInWhale', 'Finishing in Whale'),
    line: translateMain(
      'auth.callback.checkInWhale',
      'Return to Whale to check whether sign-in completed.'
    )
  })

export const oauthLoopbackStrayMessage = (): string =>
  translateMain('auth.callback.nothingToFinish', 'Nothing to finish here. Return to Whale.')
