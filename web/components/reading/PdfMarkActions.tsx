'use client'

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { AnnotationItem } from '@/lib/reading-api'
import { MarkPalette } from './MarkPalette'

type Actions = {
  open: (mark: AnnotationItem, event: MouseEvent<HTMLButtonElement>) => void
  remove: (mark: AnnotationItem) => void
}

const PdfActions = createContext<Actions | null>(null)

export function usePdfMarkActions() {
  return useContext(PdfActions)
}

// One menu for the whole document, including marks with several rectangles.
// Resolve the current version by ID so edits from the list are never lost.
export function PdfMarkActions({
  children,
  annotations,
  activeId,
  select,
  update,
  remove,
}: {
  children: ReactNode
  annotations: AnnotationItem[]
  activeId: string | null
  select: (id: string | null) => void
  update: (mark: AnnotationItem, patch: { color: string }) => Promise<boolean>
  remove: (mark: AnnotationItem) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [anchor, setAnchor] = useState<{ id: string; x: number; y: number } | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const mark =
    anchor && anchor.id === activeId
      ? annotations.find(item => item.annotation_id === activeId)
      : undefined

  useEffect(() => {
    if (!activeId) return
    function clear() {
      setAnchor(null)
      select(null)
    }
    function outside(event: Event) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) clear()
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.isComposing) clear()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [activeId, select])

  useEffect(() => {
    if (!mark || !menu.current) return
    const panel = menu.current
    const rect = panel.getBoundingClientRect()
    panel.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - rect.width - 4)) + 'px'
    panel.style.top = Math.max(4, Math.min(rect.top, window.innerHeight - rect.height - 4)) + 'px'
    panel.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    const dismiss = () => setAnchor(null)
    window.addEventListener('resize', dismiss)
    document.addEventListener('scroll', dismiss, true)
    return () => {
      window.removeEventListener('resize', dismiss)
      document.removeEventListener('scroll', dismiss, true)
    }
  }, [mark, anchor])

  // The store serializes edits and deletes, rolls back and reports errors.
  const actions = useMemo<Actions>(
    () => ({
      open(item, event) {
        event.preventDefault()
        select(item.annotation_id)
        setAnchor({ id: item.annotation_id, x: event.clientX, y: event.clientY })
      },
      remove(item) {
        setAnchor(null)
        select(null)
        void remove(item)
      },
    }),
    [remove, select]
  )

  return (
    <PdfActions.Provider value={actions}>
      {children}
      {anchor &&
        mark &&
        createPortal(
          <div
            ref={menu}
            role="dialog"
            aria-label={t('Change colour')}
            className="fixed z-[100] rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 shadow-lg [&_button[aria-pressed]]:size-6"
            style={{ left: anchor.x, top: anchor.y }}
          >
            <MarkPalette
              annotation={mark}
              busy={false}
              onRecolour={(item, color) => {
                setAnchor(null)
                void update(item, { color })
              }}
            />
            <button
              type="button"
              className="mt-2 w-full rounded px-2 py-1 text-sm text-red-600 hover:bg-[var(--muted)]"
              onClick={() => actions.remove(mark)}
            >
              {t('Delete annotation')}
            </button>
          </div>,
          document.body
        )}
    </PdfActions.Provider>
  )
}
