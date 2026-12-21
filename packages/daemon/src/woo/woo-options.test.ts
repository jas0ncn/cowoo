import { readFile } from 'node:fs/promises'
import { SUPPORTED_UI_LOCALES, WooPreferencesSchema } from '@cowoo/shared'
import { expect, it } from 'vitest'
import labels from '../i18n/locales/woo-options.json' with { type: 'json' }

it.each(SUPPORTED_UI_LOCALES)(
  'keeps Woo owner option labels in sync with desktop for %s',
  async (locale) => {
    const path = new URL(
      '../../../../apps/desktop/src/shared/i18n/locales/' + locale + '.json',
      import.meta.url
    )
    const { wooSetup } = JSON.parse(await readFile(path, 'utf8'))
    const { workStyle, temperament, replyFormat, tone } = WooPreferencesSchema.shape
    const keys = [workStyle, temperament, replyFormat, tone].flatMap((field) => field.options)
    expect(labels[locale]).toEqual(Object.fromEntries(keys.map((key) => [key, wooSetup[key]])))
  }
)
