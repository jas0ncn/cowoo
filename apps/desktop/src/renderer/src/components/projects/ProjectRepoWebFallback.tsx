import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import type { useProjectFolders } from './use-project-folders'
type Actions = ReturnType<typeof useProjectFolders>
function PathEntry({ actions, index }: { actions: Actions; index?: number }) {
  const { t } = useTranslation()
  const [path, setPath] = useState('')
  async function submit() {
    if (path.trim() && (await actions.add(path.trim(), index))) setPath('')
  }
  const label = t('project.folderPathPlaceholder')
  return (
    <div className="mt-2 flex items-center gap-2">
      <Input
        aria-label={label}
        placeholder={label}
        value={path}
        disabled={actions.busy}
        onChange={(e) => setPath(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault()
            void submit()
          }
        }}
      />
      <Button
        size="sm"
        variant="secondary"
        disabled={!path.trim() || actions.busy}
        onClick={submit}
      >
        {t('project.addFolderPath')}
      </Button>
    </div>
  )
}
export function ProjectRepoWebFallback({ actions }: { actions: Actions }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2 text-xs">
      {actions.pending.map(({ name, status, candidates }, i) => (
        <div className="rounded-lg border p-2" key={name + i}>
          <p className="break-words">
            {status === 'ambiguous'
              ? t('localWorkspace.matches', { count: candidates.length })
              : t('project.completePath', { name })}
          </p>
          {status === 'ambiguous' ? (
            <div className="max-h-36 overflow-auto">
              {candidates.map((c) => (
                <button
                  key={c.path}
                  className="block w-full truncate rounded p-2 text-left font-mono hover:bg-accent"
                  disabled={actions.busy}
                  title={c.path}
                  onClick={() => void actions.add(c.path, i)}
                >
                  {c.path}
                </button>
              ))}
            </div>
          ) : (
            <PathEntry actions={actions} index={i} />
          )}
          <div className="mt-1 flex justify-end">
            {status === 'not_found' && (
              <Button
                variant="ghost"
                size="xs"
                disabled={actions.busy}
                onClick={() => void actions.add(undefined, i)}
              >
                {t('project.selectFolder')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="xs"
              disabled={actions.busy}
              onClick={() => actions.dismiss(i)}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ))}
      <details>
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          {t('project.manual')}
        </summary>
        <PathEntry actions={actions} />
      </details>
    </div>
  )
}
