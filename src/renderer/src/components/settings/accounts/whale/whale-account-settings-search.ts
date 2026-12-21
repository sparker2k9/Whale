import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../../search/settings-search-keywords'

export const getWhaleAccountSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('auto.components.settings.whaleAccount.account', 'Whale account'),
    description: translate(
      'auto.components.settings.whaleAccount.searchDescription',
      'Sign in or out of the account used by Artifacts and Whale Relay.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.whaleAccount.keywordAccount', 'account'),
      ...translateSearchKeyword('auto.components.settings.whaleAccount.keywordLogin', 'login'),
      ...translateSearchKeyword('auto.components.settings.whaleAccount.keywordLogout', 'logout'),
      ...translateSearchKeyword('auto.components.settings.whaleAccount.keywordSignIn', 'sign in'),
      ...translateSearchKeyword('auto.components.settings.whaleAccount.keywordSignOut', 'sign out'),
      ...translateSearchKeyword('auto.components.settings.whaleAccount.keywordRelay', 'relay'),
      ...translateSearchKeyword('auto.components.settings.whaleAccount.keywordCloud', 'cloud')
    ]
  }
])
