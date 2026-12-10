'use client'

import { useEffect, useRef, useState } from 'react'

type SharedItem = { path: string }

// Tracks new uploads for the Files button's unread badge. No toast is rendered.
export default function SharedFileNotifications({ files, filesOpen, legacyAvailable, onUnreadChange }: {
  files: SharedItem[] | null
  filesOpen: boolean
  legacyAvailable: boolean
  onUnreadChange: (count: number) => void
}) {
  const seen = useRef<Set<string> | null>(null)
  const unread = useRef(new Set<string>())
  const hasLegacyBaseline = useRef(false)
  const [wideLayout, setWideLayout] = useState(false)

  useEffect(() => {
    const query = window.matchMedia('(min-width: 1280px)')
    const update = () => setWideLayout(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    const panelVisible = filesOpen || wideLayout
    if (panelVisible) unread.current.clear()
    if (files) {
      const paths = new Set(files.map(file => file.path))
      const previous = seen.current
      if (!panelVisible && previous) {
        for (const path of paths) {
          if (!previous.has(path) && (hasLegacyBaseline.current || path.startsWith('local/'))) unread.current.add(path)
        }
        for (const path of unread.current) if (!paths.has(path)) unread.current.delete(path)
      }
      seen.current = paths
      if (legacyAvailable) hasLegacyBaseline.current = true
    }
    onUnreadChange(Math.min(unread.current.size, 10))
  }, [files, filesOpen, legacyAvailable, onUnreadChange, wideLayout])

  return null
}
