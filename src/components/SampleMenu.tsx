import { useEffect, useId, useRef, useState } from 'react'
import { SAMPLE_PLANS, type SamplePlan } from '../samples'
import { ChevronDown } from './Icons'

export function SampleMenu({
  onSelect,
  activeId,
  variant = 'button',
}: {
  onSelect: (sample: SamplePlan) => void
  activeId: string | null
  variant?: 'button' | 'accent'
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open])

  useEffect(() => {
    if (open) itemRefs.current[0]?.focus()
  }, [open])

  const moveFocus = (from: number, delta: number): void => {
    const next = (from + delta + SAMPLE_PLANS.length) % SAMPLE_PLANS.length
    itemRefs.current[next]?.focus()
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((value) => !value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault()
            setOpen(true)
          }
        }}
        className={
          'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors ' +
          (variant === 'accent'
            ? 'border-transparent bg-accent text-accent-ink hover:bg-accent-hover'
            : 'border-line bg-surface text-ink hover:border-line-strong')
        }
      >
        Sample plans
        <ChevronDown width={13} height={13} className={open ? 'rotate-180' : undefined} />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Sample plans"
          className="absolute top-full right-0 z-30 mt-1.5 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-surface-raised p-1 shadow-pop"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setOpen(false)
            }
          }}
        >
          {SAMPLE_PLANS.map((sample, index) => (
            <button
              key={sample.id}
              type="button"
              role="menuitem"
              ref={(element) => {
                itemRefs.current[index] = element
              }}
              onClick={() => {
                setOpen(false)
                onSelect(sample)
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  moveFocus(index, 1)
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  moveFocus(index, -1)
                }
              }}
              className={
                'block w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-sunken ' +
                (activeId === sample.id ? 'bg-accent-soft' : '')
              }
            >
              <span className="block text-sm font-medium text-ink">{sample.title}</span>
              <span className="mt-0.5 block text-xs leading-snug text-ink-muted">
                {sample.blurb}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
