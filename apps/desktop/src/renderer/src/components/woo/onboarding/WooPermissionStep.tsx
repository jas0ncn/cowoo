import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { WelcomePermissions } from '@/components/welcome/WelcomePermissions'
import { preferencePages } from './WooPreferenceFields'
import { WooStepProgress } from './WooStepProgress'

export function WooPermissionStep({ back, finish }: { back: () => void; finish: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open>
      <DialogContent
        dismissible={false}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="woo-wizard top-0 flex h-dvh max-h-none max-w-none flex-col overflow-y-auto rounded-none border-0 bg-background p-0 text-foreground animate-none"
      >
        <div className="titlebar-drag h-8 shrink-0" />
        <div className="mx-auto my-auto w-full max-w-[51rem] pb-8 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300">
          <WelcomePermissions />
          <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center px-7 [@media(max-height:660px)]:mt-2">
            <Button variant="ghost" className="justify-self-start" onClick={back}>
              {t('welcome.back')}
            </Button>
            <WooStepProgress step={preferencePages.length + 1} />
            <Button className="h-10 justify-self-end rounded-full px-6" onClick={finish}>
              {t('wooSetup.finish')}
              <ArrowRight />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
