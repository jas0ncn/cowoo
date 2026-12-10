import { refreshDomainMapViaLearn } from '@/app-shell/growth-sync'
import { useUiShellStore } from '@/state/ui-shell-store'
import { GrowthDiffDialog } from './GrowthDiffDialog'
import { GrowthToastStack } from './GrowthToastStack'
import { ProjectDomainMapDialog } from './ProjectDomainMapDialog'

export function GrowthOverlays() {
  const domainMapProjectId = useUiShellStore((s) => s.domainMapProjectId)
  const openDomainMap = useUiShellStore((s) => s.openDomainMap)
  const closeDomainMap = useUiShellStore((s) => s.closeDomainMap)

  return (
    <>
      <GrowthToastStack
        onOpenDomainMap={openDomainMap}
        onRefreshViaLearn={refreshDomainMapViaLearn}
      />
      <GrowthDiffDialog />
      <ProjectDomainMapDialog
        projectId={domainMapProjectId}
        open={domainMapProjectId !== null}
        onOpenChange={(open) => {
          if (!open) closeDomainMap()
        }}
      />
    </>
  )
}
