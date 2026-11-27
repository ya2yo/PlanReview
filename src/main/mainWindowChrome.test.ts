import { afterEach, expect, it, vi } from 'vitest'
import { mainWindowChrome, updateMainWindowChrome } from './mainWindowChrome'

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => Object.defineProperty(process, 'platform', originalPlatform))

it('leaves the native title bar intact on darwin and only synchronizes the background', () => {
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'darwin' })
  expect(mainWindowChrome(true)).toEqual({ backgroundColor: '#151c14' })
  const win = { setBackgroundColor: vi.fn(), setTitleBarOverlay: vi.fn(() => { throw new Error('Windows API called on darwin') }) }
  updateMainWindowChrome(win, false)
  expect(win.setBackgroundColor).toHaveBeenCalledWith('#f5f8f2')
  expect(win.setTitleBarOverlay).not.toHaveBeenCalled()
})

it('creates and updates the Windows title-bar overlay with the same colors as the background', () => {
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'win32' })
  const win = { setBackgroundColor: vi.fn(), setTitleBarOverlay: vi.fn() }
  expect(mainWindowChrome(false)).toEqual({
    backgroundColor: '#f5f8f2', titleBarStyle: 'hidden', titleBarOverlay: { color: '#f5f8f2', symbolColor: '#1d2b1a', height: 34 }
  })
  updateMainWindowChrome(win, true)
  expect(win.setBackgroundColor).toHaveBeenCalledWith('#151c14')
  expect(win.setTitleBarOverlay).toHaveBeenCalledWith({ color: '#151c14', symbolColor: '#e6ede3', height: 34 })
})
