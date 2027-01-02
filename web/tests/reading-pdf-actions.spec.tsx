import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { AnnotationLayer } from '@/components/reading/AnnotationLayer'
import { PdfMarkActions } from '@/components/reading/PdfMarkActions'
import { initI18n } from '@/i18n/init'
import type { AnnotationItem } from '@/lib/reading-api'

initI18n('en')
const mark = {
  annotation_id: 'green',
  author: 'assistant',
  kind: 'highlight',
  color: 'green',
  quote: 'two lines',
  note: 'my note',
  rects: [
    [0, 0, 1, 0.1],
    [0, 0.1, 0.5, 0.2],
  ],
} as AnnotationItem
const neighbor = {
  ...mark,
  annotation_id: 'other',
  kind: 'underline',
  note: 'nearby',
} as AnnotationItem
const annotations = [mark, neighbor, { ...mark, annotation_id: 'pending-1', note: 'saving' }]

function setup() {
  const remove = vi.fn().mockResolvedValue(false)
  const update = vi.fn().mockResolvedValue(false)
  function Page() {
    const [id, select] = useState<string | null>(null)
    return (
      <PdfMarkActions
        annotations={annotations}
        activeId={id}
        select={select}
        update={update}
        remove={remove}
      >
        <AnnotationLayer
          annotations={annotations}
          highlightedAnnotationId={id}
          onAnnotationClick={item => select(item.annotation_id)}
        />
        <input />
      </PdfMarkActions>
    )
  }
  render(<Page />)
  const [first, second] = screen.getAllByRole('button', { name: 'my note' })
  return { first, second, update, remove }
}

it('targets the entire saved annotation from either rectangle, preserving the original on failure', () => {
  const { first, second, update, remove } = setup()
  fireEvent.contextMenu(second, { clientX: 50, clientY: 120 })
  const panel = within(screen.getByRole('dialog'))
  expect(panel.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true')
  expect(first).toHaveAttribute('aria-pressed', 'true')
  expect(second).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(panel.getByRole('button', { name: 'Yellow' }))
  expect(update).toHaveBeenCalledWith(mark, { color: 'yellow' })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(first, { ctrlKey: true })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(second).toHaveAttribute('aria-pressed', 'false')
  fireEvent.contextMenu(screen.getAllByLabelText('nearby')[0])
  fireEvent.click(screen.getByText('Delete annotation'))
  expect(remove).toHaveBeenCalledWith(neighbor)
  fireEvent.contextMenu(screen.getAllByLabelText('saving')[0])
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each(['Backspace', 'Delete'])('requires a focused, explicitly selected mark for %s', key => {
  const { first, second, remove } = setup()
  fireEvent.mouseOver(first)
  act(() => first.focus())
  fireEvent.keyDown(first, { key })
  fireEvent.click(first)
  fireEvent.keyDown(first, { key, isComposing: true })
  fireEvent.keyDown(first, { key, keyCode: 229 })
  fireEvent.keyDown(first, { key, repeat: true })
  window.getSelection()?.selectAllChildren(document.body)
  fireEvent.keyDown(first, { key })
  window.getSelection()?.removeAllRanges()
  const input = screen.getByRole('textbox')
  act(() => input.focus())
  fireEvent.keyDown(input, { key })
  fireEvent.keyDown(first, { key })
  fireEvent.click(first)
  fireEvent.pointerDown(document.body)
  fireEvent.keyDown(first, { key })
  expect(remove).not.toHaveBeenCalled()
  fireEvent.click(second)
  fireEvent.keyDown(second, { key })
  expect(remove).toHaveBeenCalledExactlyOnceWith(mark)
})
