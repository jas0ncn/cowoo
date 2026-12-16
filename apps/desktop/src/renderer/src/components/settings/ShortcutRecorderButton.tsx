import { useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_SCREEN_SNAP_SHORTCUT } from '@cowoo/shared'
import { recordedAccelerator } from '../../../../shared/screen-snap-accelerator'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

function shortcutLabel(shortcut: string) {
  if (window.cowooDesktop?.platform !== 'darwin') return shortcut
  return shortcut.replace(
    /Command\+|Control\+|Alt\+|Shift\+/g,
    (key) =>
      ({
        'Command+': '⌘',
        'Control+': '⌃',
        'Alt+': '⌥',
        'Shift+': '⇧'
      })[key] ?? key
  )
}

export function ShortcutRecorderButton({
  shortcut,
  disabled,
  onChange
}: {
  shortcut: string
  disabled?: boolean
  onChange(shortcut: string): Promise<void>
}) {
  const { t } = useTranslation()
  const [recording, setRecording] = useState(false)
  const active = useRef(false)
  const [invalid, setInvalid] = useState(false)
  const api = window.cowooDesktop?.screenSnap

  const stop = useCallback(async () => {
    if (active.current) {
      active.current = false
      setRecording(false)
      setInvalid(false)
      await api?.recordShortcut(false)
    }
  }, [api])
  useEffect(() => {
    const cancel = () => void stop()
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      if (active.current) void api?.recordShortcut(false)
    }
  }, [api, stop])

  return (
    <div className="flex items-center gap-1.5">
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-pressed={recording}
        aria-invalid={invalid}
        aria-label={t('screenSnap.shortcut')}
        onClick={(event) => {
          if (active.current) {
            void stop()
            return
          }
          event.currentTarget.focus()
          active.current = true
          setRecording(true)
          void api?.recordShortcut(true)
        }}
        onBlur={() => void stop()}
        onKeyDown={(event) => {
          if (!active.current) return
          event.preventDefault()
          event.stopPropagation()
          if (event.repeat || /^(Control|Meta|Alt|Shift)$/.test(event.key)) return
          if (event.key === 'Escape') {
            void stop()
            return
          }
          const nextShortcut = recordedAccelerator(event)
          if (!nextShortcut) setInvalid(true)
          else void stop().then(() => onChange(nextShortcut))
        }}
      >
        {recording
          ? t(invalid ? 'screenSnap.useModifier' : 'screenSnap.record')
          : shortcutLabel(shortcut)}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => void onChange(DEFAULT_SCREEN_SNAP_SHORTCUT)}
        disabled={disabled || recording}
      >
        {t('screenSnap.reset')}
      </Button>
    </div>
  )
}
