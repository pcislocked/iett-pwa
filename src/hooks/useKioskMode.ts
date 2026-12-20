import { useEmbedConfig } from '@/hooks/useEmbedConfig'

/**
 * useKioskMode
 *
 * Returns true when running in kiosk or headless embed mode:
 * /embed/*, ?kiosk=1|true, or ?embed=1|true
 */
export function useKioskMode(): boolean {
  return useEmbedConfig().isHeadless
}
