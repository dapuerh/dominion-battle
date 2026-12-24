import { useCallback } from 'react'
import { useConfigStore } from '../store/useConfigStore'
import { localizeText } from './i18n'

/** Hook returning a memoized translator bound to the current zh-TW / zh-CN language */
export function useT() {
  const language = useConfigStore((s) => s.language)
  const t = useCallback((text: string) => localizeText(text, language), [language])
  return { t, language }
}
