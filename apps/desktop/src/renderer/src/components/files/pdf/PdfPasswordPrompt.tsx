import { Eye, EyeOff, Lock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function PdfPasswordPrompt({
  fileName,
  error,
  onSubmit
}: {
  readonly fileName: string
  readonly error: boolean
  onSubmit(password: string): void
}) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    if (error) inputRef.current?.select()
  }, [error])

  return (
    <div className="pdf-canvas-viewport flex min-h-0 flex-1 items-center justify-center p-6">
      <form
        className="w-full max-w-xs rounded-xl border border-border bg-card p-5 text-center shadow-xs"
        onSubmit={(event) => {
          event.preventDefault()
          if (!password) return
          onSubmit(password)
        }}
      >
        <div className="mx-auto flex size-10 items-center justify-center rounded-xl border border-border/70 bg-muted/70 text-muted-foreground">
          <Lock className="size-4" aria-hidden />
        </div>
        <p className="mt-3 truncate text-sm font-medium text-foreground" title={fileName}>
          {fileName}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t(
            'pdfPreview.passwordPrompt',
            'This PDF is password-protected. Enter the password to preview.'
          )}
        </p>
        <div className="relative mt-4">
          <input
            ref={inputRef}
            type={visible ? 'text' : 'password'}
            value={password}
            autoComplete="off"
            placeholder={t('pdfPreview.passwordPlaceholder', 'Password')}
            aria-label={t('pdfPreview.passwordPlaceholder', 'Password')}
            className="h-8 w-full rounded-md border border-border bg-background pr-8 pl-2.5 text-xs text-foreground outline-none focus:border-ring"
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="button"
            aria-label={
              visible
                ? t('pdfPreview.hidePassword', 'Hide password')
                : t('pdfPreview.showPassword', 'Show password')
            }
            onClick={() => setVisible((v) => !v)}
            className="absolute inset-y-0 right-1 inline-flex items-center px-1.5 text-muted-foreground hover:text-foreground"
          >
            {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-2 text-left text-xs text-destructive">
            {t('pdfPreview.passwordIncorrect', 'Incorrect password. Please try again.')}
          </p>
        )}
        <Button
          type="submit"
          variant="default"
          size="sm"
          className="mt-3 w-full"
          disabled={!password}
        >
          {t('pdfPreview.unlock', 'Unlock')}
        </Button>
      </form>
    </div>
  )
}
