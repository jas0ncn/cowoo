import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NotificationSettingsSchema,
  type NotificationDeliveryMode,
  type NotificationSettings,
  type NotificationTypeSettings
} from '@cowoo/shared'
import { create } from 'zustand'

const STORAGE_KEY = 'cowoo.notifications.settings'

export type NotificationTypeSettingKey = keyof NotificationTypeSettings

interface NotificationSettingsState {
  settings: NotificationSettings
  setEnabled(enabled: boolean): void
  setSound(sound: boolean): void
  setTypeMode(key: NotificationTypeSettingKey, mode: NotificationDeliveryMode): void
}

function loadSettings(): NotificationSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_NOTIFICATION_SETTINGS
    const parsed = NotificationSettingsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : DEFAULT_NOTIFICATION_SETTINGS
  } catch {
    return DEFAULT_NOTIFICATION_SETTINGS
  }
}

function persist(settings: NotificationSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    /* Keep settings usable when storage is unavailable. */
  }
}

export const useNotificationSettingsStore = create<NotificationSettingsState>((set, get) => ({
  settings: loadSettings(),

  setEnabled(enabled) {
    const settings = { ...get().settings, enabled }
    persist(settings)
    set({ settings })
  },

  setSound(sound) {
    const settings = { ...get().settings, sound }
    persist(settings)
    set({ settings })
  },

  setTypeMode(key, mode) {
    const settings: NotificationSettings = {
      ...get().settings,
      types: { ...get().settings.types, [key]: mode }
    }
    persist(settings)
    set({ settings })
  }
}))
