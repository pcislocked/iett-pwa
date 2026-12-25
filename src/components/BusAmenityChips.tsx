import { useTranslation } from 'react-i18next'
import type { Amenities, BusPosition } from '@/api/client'

export interface BusAmenityChipsProps {
  amenities?: Amenities | null
  bus?: Partial<BusPosition> | null
  className?: string
  testId?: string
}

function resolveAmenities(
  amenities?: Amenities | null,
  bus?: Partial<BusPosition> | null,
): Amenities | null {
  if (amenities !== undefined) {
    if (!amenities) return null
    const hasAny =
      amenities.usb !== undefined ||
      amenities.wifi !== undefined ||
      amenities.ac !== undefined ||
      amenities.accessible !== undefined ||
      amenities.bicycle !== undefined
    return hasAny ? amenities : null
  }
  if (!bus) return null
  const hasAny =
    bus.has_usb != null ||
    bus.has_wifi != null ||
    bus.is_air_conditioned != null ||
    bus.accessible != null ||
    bus.has_bicycle_rack != null
  if (!hasAny) return null
  return {
    usb: bus.has_usb ?? null,
    wifi: bus.has_wifi ?? null,
    ac: bus.is_air_conditioned ?? null,
    accessible: bus.accessible ?? null,
    bicycle: bus.has_bicycle_rack ?? null,
  }
}

/**
 * Uniform 5-chip vehicle amenity strip shared across StopPage and MapPage.
 * Hidden only when the amenity object is absent/null (all 5 flags unknown).
 */
export default function BusAmenityChips({
  amenities,
  bus,
  className = 'px-4 py-3 flex gap-2 justify-center flex-wrap',
  testId = 'amenity-icons',
}: BusAmenityChipsProps) {
  const { t } = useTranslation()
  const resolved = resolveAmenities(amenities, bus)
  if (!resolved) return null

  const items: { key: string; label: string; icon: string; value: boolean | null | undefined }[] = [
    { key: 'usb', label: t('amenities.usb', { defaultValue: 'USB' }), icon: '🔌', value: resolved.usb },
    { key: 'wifi', label: t('amenities.wifi', { defaultValue: 'Wi-Fi' }), icon: '📶', value: resolved.wifi },
    { key: 'ac', label: t('amenities.ac', { defaultValue: 'Klima' }), icon: '❄️', value: resolved.ac },
    { key: 'accessible', label: t('amenities.accessible', { defaultValue: 'Engelli' }), icon: '♿', value: resolved.accessible },
    { key: 'bicycle', label: t('amenities.bicycle', { defaultValue: 'Bisiklet' }), icon: '🚲', value: resolved.bicycle },
  ]

  return (
    <div data-testid={testId} className={className}>
      {items.map((item) => (
        <span
          key={item.key}
          data-amenity={item.key}
          data-available={item.value === true ? 'true' : 'false'}
          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
            item.value === true
              ? 'bg-emerald-900/50 text-emerald-400'
              : 'bg-surface-muted text-text-muted line-through'
          }`}
        >
          {item.icon} {item.label}
        </span>
      ))}
    </div>
  )
}
