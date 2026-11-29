/**
 * usePageTitle — sets document.title for each page.
 * Always appends " · Knowly" unless it's the root title.
 */
import { useEffect } from 'react'

export function usePageTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · Knowly` : 'Knowly'
    return () => {
      document.title = 'Knowly'
    }
  }, [title])
}
