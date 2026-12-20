import type { Location, NavigateFunction } from 'react-router-dom'

export type SettingsSection = 'language' | 'appearance' | 'stop' | 'map' | 'advanced'

export const VALID_SETTINGS_SECTIONS: readonly SettingsSection[] = [
  'language',
  'appearance',
  'stop',
  'map',
  'advanced',
]

export const SETTINGS_RETURN_SECTION_KEY = 'iett:settings-return-section'
export const SETTINGS_SCROLL_Y_KEY = 'iett:settings-scroll-y'

export function parseSettingsSection(raw: string | null): SettingsSection | null {
  if (!raw) return null
  return (VALID_SETTINGS_SECTIONS as readonly string[]).includes(raw)
    ? (raw as SettingsSection)
    : null
}

export function getActiveSettingsSection(pathname: string, search: string): SettingsSection | null {
  if (pathname !== '/settings') return null
  return parseSettingsSection(new URLSearchParams(search).get('section'))
}

export function isSettingsSubmenuLocation(pathname: string, search: string): boolean {
  return getActiveSettingsSection(pathname, search) !== null
}

export function rememberSettingsReturnContext(section: SettingsSection, scrollTop?: number): void {
  try {
    sessionStorage.setItem(SETTINGS_RETURN_SECTION_KEY, section)
    if (typeof scrollTop === 'number' && Number.isFinite(scrollTop)) {
      sessionStorage.setItem(SETTINGS_SCROLL_Y_KEY, String(Math.max(0, Math.round(scrollTop))))
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export function navigateBackFromSettingsSubmenu(
  navigate: NavigateFunction,
  location: Pick<Location, 'pathname' | 'search' | 'state'>,
): void {
  const section = getActiveSettingsSection(location.pathname, location.search)
  if (section) {
    try {
      sessionStorage.setItem(SETTINGS_RETURN_SECTION_KEY, section)
    } catch {
      // Ignore storage access errors
    }
  }
  const fromRoot = Boolean(
    (location.state as { fromSettingsRoot?: boolean } | null)?.fromSettingsRoot,
  )
  if (fromRoot) {
    navigate(-1)
  } else {
    navigate('/settings', { replace: true })
  }
}
