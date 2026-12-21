import { View, Text } from 'react-native'
import { Copy, ExternalLink, FolderOpen, GitBranch } from 'lucide-react-native'
import type { ConnectionPresentationModel } from '../screen-state/use-mobile-tasks-connection-presentation'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { LIST_LEADING_INSET, ListGroup, ListRow } from '../../components/list/ListGroup'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { openExternalLink } from '../../platform/external-links/external-link'
import {
  AddProjectView,
  addProjectViewBusy,
  addProjectViewFills
} from '../../project-admission/AddProjectView'
import { TASK_SECONDARY_DRAWER_Z_INDEX } from '../task-list/mobile-tasks-options'
import type { MobileTasksAddProject } from './use-mobile-tasks-add-project'

// "Repository not in Whale" for a GitHub Project item: clone it or pick its folder, as views of this one drawer.
export function renderMobileTasksProjectMissingRepoDrawer(
  model: ConnectionPresentationModel,
  addProject: MobileTasksAddProject
) {
  const {
    colors,
    styles,
    t,
    copiedLinkKey,
    copyTextToClipboard,
    projectRepoNotInWhale,
    setProjectRepoNotInWhale,
    taskUiReady
  } = model
  // Only an item whose repository is known can be cloned or matched to a folder; older hosts can't add one.
  const addHere = projectRepoNotInWhale?.row ? addProject.hostLabel : null
  const adding = addProject.flow.page !== null
  const fills = addProjectViewFills(addProject.flow.page)
  return (
    <BottomDrawer
      visible={taskUiReady && (projectRepoNotInWhale != null || adding)}
      onClose={() => {
        setProjectRepoNotInWhale(null)
        if (adding) {
          addProject.flow.exit()
        }
      }}
      // Layer above the project detail rendered later in the shared host.
      zIndex={TASK_SECONDARY_DRAWER_Z_INDEX}
      // Clone and Choose its folder are this drawer's own views, never a sheet over it.
      dismissible={!addProjectViewBusy(addProject.flow)}
      fillAvailable={fills}
      contentScrollable={!fills}
      dragContentToDismiss={!fills}
    >
      {adding ? (
        <AddProjectView flow={addProject.flow} />
      ) : projectRepoNotInWhale ? (
        <View>
          {addHere ? (
            <>
              <SheetHeader
                title={t('tasks.projectDetailDrawer.notInWhale', 'Not in Whale')}
                subtitle={`${projectRepoNotInWhale.owner}/${projectRepoNotInWhale.repo}`}
              />
              <ListGroup separatorInset={LIST_LEADING_INSET}>
                <ListRow
                  key="clone"
                  title={t('tasks.projectDetailDrawer.cloneTo', 'Clone to {{host}}', {
                    host: addHere
                  })}
                  leading={<GitBranch size={16} color={colors.textPrimary} />}
                  onPress={() => addProject.start('clone')}
                />
                <ListRow
                  key="folder"
                  title={t('tasks.projectDetailDrawer.chooseItsFolder', 'Choose its folder…')}
                  leading={<FolderOpen size={16} color={colors.textPrimary} />}
                  onPress={() => addProject.start('folder')}
                />
              </ListGroup>
              <View style={styles.groupGap} />
            </>
          ) : (
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                {t('tasks.projectDetailDrawer.repositoryNotInWhale', 'Repository not in Whale')}
              </Text>
              <Text style={styles.sheetSubtitle}>
                {t(
                  'tasks.projectDetailDrawer.addRepositoryFromDesktop',
                  '{{repository}} is not added to Whale. Add this repository from the desktop app, then refresh mobile Tasks.',
                  { repository: `${projectRepoNotInWhale.owner}/${projectRepoNotInWhale.repo}` }
                )}
              </Text>
            </View>
          )}

          <ListGroup separatorInset={LIST_LEADING_INSET}>
            {projectRepoNotInWhale.url ? (
              <ListRow
                key="open"
                title={t('tasks.projectDetailDrawer.openInGitHub', 'Open in GitHub')}
                leading={<ExternalLink size={16} color={colors.textPrimary} />}
                onPress={() => {
                  if (projectRepoNotInWhale.url) {
                    void openExternalLink(projectRepoNotInWhale.url)
                  }
                }}
              />
            ) : null}
            <ListRow
              key="copy"
              title={
                copiedLinkKey ===
                `project-repo:${projectRepoNotInWhale.owner}/${projectRepoNotInWhale.repo}`
                  ? t('common.copied', 'Copied')
                  : t('tasks.projectDetailDrawer.copyRepository', 'Copy repository')
              }
              leading={<Copy size={16} color={colors.textPrimary} />}
              onPress={() =>
                void copyTextToClipboard(
                  `project-repo:${projectRepoNotInWhale.owner}/${projectRepoNotInWhale.repo}`,
                  `${projectRepoNotInWhale.owner}/${projectRepoNotInWhale.repo}`
                )
              }
            />
          </ListGroup>
        </View>
      ) : null}
    </BottomDrawer>
  )
}
