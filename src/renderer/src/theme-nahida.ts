import './theme-nahida.css'

const DEFAULT_BG_Y = '14%'

/** Sync Nahida background vertical position with the active main-content scroll container. */
function initNahidaParallax(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (location.hash === '#float' || location.hash === '#timer') return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

  const root = document.documentElement
  let pendingY: string | null = null
  let rafId = 0

  const setBgY = (value: string) => {
    pendingY = value
    if (rafId) return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      if (pendingY !== null) {
        root.style.setProperty('--nahida-bg-y', pendingY)
        pendingY = null
      }
    })
  }

  document.addEventListener(
    'scroll',
    (event) => {
      const el = event.target
      if (!(el instanceof HTMLElement)) return
      if (!el.closest('.app > .content') || el.closest('dialog')) return
      if (el.matches('textarea, input, select')) return
      const maxScroll = el.scrollHeight - el.clientHeight
      if (maxScroll <= 40) return
      const ratio = Math.min(1, Math.max(0, el.scrollTop / maxScroll))
      setBgY(`${(ratio * 100).toFixed(2)}%`)
    },
    true
  )

  // Reset framing when switching sidebar views so non-scrolling pages frame the portrait cleanly.
  document.addEventListener('click', (event) => {
    const target = event.target
    if (target instanceof Element && target.closest('.sidebar .nav-item:not(.is-tool)')) {
      setBgY(DEFAULT_BG_Y)
    }
  })
}

initNahidaParallax()
