import { useEffect } from 'react'
import { createPortal } from 'react-dom'

const MENU_W = 210
const MENU_H = 96 // two items + borders, used for flip-up math

/**
 * "Send Reminder" dropdown rendered in a portal at document.body with
 * position:fixed, so it is never clipped by overflow-x-auto table wrappers.
 * Flips upward when there isn't room below the trigger, and closes on
 * outside click, Escape, scroll, or resize.
 *
 * @param {{id: *, rect: DOMRect}|null} anchor  trigger button + its viewport rect
 * @param {(type: '24h'|'1h') => void} onSelect
 * @param {() => void} onClose
 * @param {boolean} [loading]
 */
export default function ReminderMenu({ anchor, onSelect, onClose, loading = false }) {
  useEffect(() => {
    if (!anchor) return undefined
    const close = () => onClose()
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    // capture phase: catches scrolls inside the table container too
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [anchor, onClose])

  if (!anchor) return null

  const rect = anchor.rect
  const spaceBelow = window.innerHeight - rect.bottom
  const placeAbove = spaceBelow < MENU_H + 8
  const top = placeAbove
    ? Math.max(8, rect.top - MENU_H - 4)
    : rect.bottom + 4
  const left = Math.min(Math.max(8, rect.right - MENU_W), window.innerWidth - MENU_W - 8)

  const itemStyle = {
    display: 'block', width: '100%', textAlign: 'left', padding: '0.55rem 0.85rem',
    fontSize: '0.82rem', border: 'none', background: 'none', cursor: 'pointer',
  }
  const hover = (e) => { e.currentTarget.style.background = '#F1F5F9' }
  const unhover = (e) => { e.currentTarget.style.background = 'none' }

  return createPortal(
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 1999 }} onClick={onClose} />
      <div
        role="menu"
        style={{
          position: 'fixed', top, left, width: MENU_W, zIndex: 2000,
          background: '#fff', border: '1px solid #E2E8F0', borderRadius: '8px',
          boxShadow: '0 10px 25px -5px rgba(0,0,0,0.18)', overflow: 'hidden',
        }}
      >
        <button type="button" role="menuitem" style={itemStyle} disabled={loading}
          onMouseEnter={hover} onMouseLeave={unhover}
          onClick={() => onSelect('24h')}>
          Send 24-Hour Reminder
        </button>
        <button type="button" role="menuitem" style={{ ...itemStyle, borderTop: '1px solid #F1F5F9' }} disabled={loading}
          onMouseEnter={hover} onMouseLeave={unhover}
          onClick={() => onSelect('1h')}>
          Send 1-Hour Reminder
        </button>
      </div>
    </>,
    document.body
  )
}
