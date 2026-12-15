import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import cowooLogo from '@/assets/cowoo-logo.webp'

export function ProjectWelcome({
  projectName,
  hasContent,
  titleRef
}: {
  projectName: string
  hasContent: boolean
  titleRef: RefObject<HTMLHeadingElement | null>
}) {
  const { t } = useTranslation()

  return (
    <>
      <DialogHeader className="mb-0 grid min-h-33 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 space-y-0 overflow-hidden rounded-t-xl border-b border-primary/15 bg-linear-to-br from-primary/20 via-brand-soft to-card px-6 pt-7 pb-5 sm:px-8">
        <div className="min-w-0 space-y-2">
          <DialogTitle
            ref={titleRef}
            tabIndex={-1}
            className="text-2xl leading-tight font-semibold tracking-tight outline-none sm:text-[30px]"
          >
            {t('project.meetLeadTitle', 'Meet your Lead')}
          </DialogTitle>
          <p className="text-sm leading-snug wrap-anywhere text-muted-foreground">
            {t('project.welcomeTitle', 'Welcome to {{projectName}}', { projectName })}
          </p>
        </div>
        <img src={cowooLogo} alt="" className="h-auto w-21 sm:w-28" />
      </DialogHeader>
      <DialogDescription className="px-6 pt-6 text-base leading-relaxed sm:px-8">
        <span className="block font-medium text-foreground">
          {t(
            'project.welcomeLeadDescription',
            'Give this project a Lead to plan tasks, manage the workspace, and coordinate your agents.'
          )}
        </span>
        <span className="mt-2 block">
          {hasContent
            ? t(
                'project.welcomeLinkedDescription',
                'Start with a review of the folders you linked. Your Lead can suggest a team, and you decide who joins.'
              )
            : t(
                'project.welcomeEmptyDescription',
                'Start by telling your Lead what you want to build.'
              )}
        </span>
      </DialogDescription>
    </>
  )
}
