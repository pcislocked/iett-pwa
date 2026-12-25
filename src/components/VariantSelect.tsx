import { RouteMetadata, RouteStop } from '@/api/client'
import { useTranslation } from 'react-i18next'
import { useState, useRef, useEffect, useMemo } from 'react'
import { getVariantDisplayName } from '@/utils/variantUtils'
import { extractDeparCode } from '@/utils/etaFormat'
import {
  isGhostVariant,
  isHiddenDirection,
  isPrimaryRuleVariant,
  type RouteRule,
} from '@/utils/routeRulesEngine'

interface VariantSelectProps {
  metadata: RouteMetadata[] | null
  stopsDirections: string[]
  selectedVariant: string
  selectedDirection: string
  onChange: (variantCode: string, directionCode: string) => void
  stops?: RouteStop[] | null
  variantBusCounts?: Record<string, number>
  rule?: RouteRule | null
}

interface VariantOption {
  code: string
  name: string
  isCanonical: boolean
}

export function VariantSelect({ metadata, stopsDirections, selectedVariant, selectedDirection, onChange, stops, variantBusCounts, rule }: VariantSelectProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [dropdownLayout, setDropdownLayout] = useState<{ maxHeight: number; openUp: boolean }>({
    maxHeight: 240,
    openUp: false,
  })
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listboxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      const vh = typeof window !== 'undefined' ? window.innerHeight : 600
      if (!rect) return
      const spaceBelow = Math.max(0, vh - rect.bottom - 16)
      const spaceAbove = Math.max(0, rect.top - 16)
      const openUp = spaceBelow < 150 && spaceAbove > spaceBelow
      const avail = openUp ? spaceAbove : spaceBelow
      setDropdownLayout({
        maxHeight: Math.max(120, Math.min(340, avail > 0 ? Math.floor(avail) : 220)),
        openUp,
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    const raf = window.requestAnimationFrame(() => {
      const box = listboxRef.current
      if (!box) return
      const selected = box.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
      const first = box.querySelector<HTMLElement>('[role="option"]')
      ;(selected ?? first)?.focus()
    })
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.cancelAnimationFrame(raf)
    }
  }, [isOpen])

  // Build the hierarchical variant list
  const groups = useMemo(() => {
    // Group Gidiş (direction=0) and Dönüş (direction=1)
    const buildGroup = (dirLetter: string, dirNum: number, label: string) => {
      if (isHiddenDirection(rule, dirLetter)) return null
      const groupVariants = metadata
        ? metadata.filter((m) => m.direction === dirNum && !isGhostVariant(rule, m.variant_code))
        : []
      if (groupVariants.length === 0 && !stopsDirections.includes(dirLetter)) return null

      const rulePrimary = rule?.primaryVariantByDirection?.[dirLetter]?.toUpperCase()
      const options: VariantOption[] = groupVariants.map(m => {
        const variantStops = stops?.filter(s => s.route_code === m.variant_code)
        const isRulePrimary = Boolean(rulePrimary && m.variant_code.toUpperCase() === rulePrimary)
        return {
          code: m.variant_code,
          name: getVariantDisplayName({ variantCode: m.variant_code, metadata: m, variantStops }),
          isCanonical: rulePrimary
            ? isRulePrimary
            : m.variant_code.endsWith('_G0') || m.variant_code.endsWith('_D0'),
        }
      })

      if (options.length === 0 && stopsDirections.includes(dirLetter)) {
        // Fallback option when metadata is missing but we have stops for this direction
        options.push({ code: `UNKNOWN_${dirLetter}`, name: label, isCanonical: true })
      }

      // Sort: Canonical first, then alphabetical
      options.sort((a, b) => {
        if (a.isCanonical && !b.isCanonical) return -1
        if (!a.isCanonical && b.isCanonical) return 1
        return a.name.localeCompare(b.name)
      })

      return {
        directionCode: dirLetter,
        label,
        options
      }
    }

    const gGroup = buildGroup('G', 0, t('routes.directionG', 'Gidiş'))
    const dGroup = buildGroup('D', 1, t('routes.directionD', 'Dönüş'))

    return [gGroup, dGroup].filter(Boolean) as { directionCode: string, label: string, options: VariantOption[] }[]
  }, [metadata, stopsDirections, stops, t, rule])

  // Precompute which variant codes have an ordered stop_code list identical to their direction's _D0/_G0
  const identicalToCanonicalCodes = useMemo(() => {
    const identical = new Set<string>()
    if (!stops?.length) return identical
    const byDirAndVariant = new Map<string, Map<string, RouteStop[]>>()
    for (const s of stops) {
      if (!s.route_code) continue
      const dir = s.direction
      let dirMap = byDirAndVariant.get(dir)
      if (!dirMap) {
        dirMap = new Map()
        byDirAndVariant.set(dir, dirMap)
      }
      const list = dirMap.get(s.route_code) ?? []
      list.push(s)
      dirMap.set(s.route_code, list)
    }
    const toSig = (list: RouteStop[]): string =>
      [...list]
        .sort((a, b) => a.sequence - b.sequence)
        .map((s) => s.stop_code)
        .join('|')

    for (const dirMap of byDirAndVariant.values()) {
      let canonicalSig: string | null = null
      for (const [vCode, vStops] of dirMap.entries()) {
        if (/_[DG]0$/i.test(vCode) && vStops.length > 0) {
          canonicalSig = toSig(vStops)
          break
        }
      }
      if (!canonicalSig) continue
      for (const [vCode, vStops] of dirMap.entries()) {
        if (!/_[DG]0$/i.test(vCode) && vStops.length > 0 && toSig(vStops) === canonicalSig) {
          identical.add(vCode.toUpperCase())
        }
      }
    }
    return identical
  }, [stops])

  const shouldShowDeparPill = (code: string): boolean => {
    if (!extractDeparCode(code)) return false
    if (isPrimaryRuleVariant(rule, code)) return false
    if (identicalToCanonicalCodes.has(code.toUpperCase())) return false
    return true
  }

  let currentOption: (VariantOption & { directionCode: string }) | null = null
  if (groups.length > 0) {
    for (const g of groups) {
      if (g.directionCode === selectedDirection) {
        const opt = g.options.find(o => o.code === selectedVariant)
        if (opt) {
          currentOption = { ...opt, directionCode: g.directionCode }
          break
        }
      }
    }
    if (!currentOption) {
      const fallbackGroup = groups.find(g => g.directionCode === selectedDirection) || groups[0]
      currentOption = {
        ...(fallbackGroup.options[0] || { name: t('common.selectOption', 'Seçiniz'), code: '' }),
        directionCode: fallbackGroup.directionCode,
      }
    }
  }

  if (groups.length === 0 || !currentOption) return null
  if (groups.length === 1 && groups[0].options.length <= 1) return null // Hide if only one variant overall

  const formatLabelWithCount = (name: string, code: string): string => {
    const count = variantBusCounts?.[code] ?? 0
    return count > 0 ? `${name} (${count})` : name
  }

  return (
    <div className="flex flex-col gap-1.5 mb-3" ref={containerRef}>
      <label className="text-[10px] font-medium text-text-muted uppercase tracking-wider px-1">
        {t('route.variant', 'Güzergah Seçimi')}
      </label>
      <div className="relative">
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((prev) => !prev)}
          onKeyDown={(e) => {
            if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              e.stopPropagation()
              setIsOpen(true)
            }
          }}
          className="w-full bg-surface-card border border-surface-border hover:border-brand-500 rounded-xl px-3 py-2.5 text-sm text-text-primary focus:outline-none transition-colors flex items-center justify-between shadow-sm"
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="truncate text-left font-medium">
              {formatLabelWithCount(currentOption.name, currentOption.code)}
            </span>
            {shouldShowDeparPill(currentOption.code) && (
              <span
                data-testid="variant-depar-pill"
                className="shrink-0 inline-flex items-center font-bold uppercase tracking-wider rounded bg-amber-500/15 text-amber-500 dark:text-amber-400 border border-amber-500/30 text-[9px] leading-tight px-1 py-0"
              >
                {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
              </span>
            )}
          </div>
          <svg className={`w-4 h-4 text-text-secondary transition-transform shrink-0 ml-2 ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {isOpen && (
          <div
            ref={listboxRef}
            role="listbox"
            data-dpad-escape-trap="true"
            style={{ maxHeight: `${dropdownLayout.maxHeight}px` }}
            onKeyDown={(e) => {
              const items = Array.from(
                listboxRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
              )
              if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') {
                e.preventDefault()
                e.stopPropagation()
                setIsOpen(false)
                triggerRef.current?.focus()
                return
              }
              if (e.key === 'Tab') {
                setIsOpen(false)
                return
              }
              if (items.length === 0) return
              const idx = items.indexOf(document.activeElement as HTMLElement)
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                e.stopPropagation()
                const next = items[(idx + 1 + items.length) % items.length]
                next?.focus()
                next?.scrollIntoView?.({ block: 'nearest' })
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                e.stopPropagation()
                const prev = items[(idx - 1 + items.length) % items.length]
                prev?.focus()
                prev?.scrollIntoView?.({ block: 'nearest' })
              } else if (e.key === 'Home') {
                e.preventDefault()
                e.stopPropagation()
                items[0]?.focus()
                items[0]?.scrollIntoView?.({ block: 'nearest' })
              } else if (e.key === 'End') {
                e.preventDefault()
                e.stopPropagation()
                const last = items[items.length - 1]
                last?.focus()
                last?.scrollIntoView?.({ block: 'nearest' })
              }
            }}
            className={`absolute z-50 left-0 right-0 bg-surface-card border border-surface-border rounded-xl shadow-xl overflow-x-hidden overflow-y-auto overscroll-contain ${
              dropdownLayout.openUp ? 'bottom-full mb-2' : 'top-full mt-2'
            }`}
          >
            {groups.map((g, gIdx) => (
              <div key={g.directionCode} className={gIdx > 0 ? "border-t border-surface-border" : ""}>
                <div className="px-3 py-1.5 bg-surface-muted border-b border-surface-border text-[10px] font-bold text-text-secondary uppercase tracking-wider sticky top-0 z-10">
                  {t('route.directionName', { name: g.label, defaultValue: '{{name}} Yönü' })}
                </div>
                <div className="flex flex-col pb-1">
                  {g.options.map((opt) => {
                    const isSelected = selectedDirection === g.directionCode && selectedVariant === opt.code
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          onChange(opt.code, g.directionCode)
                          setIsOpen(false)
                          triggerRef.current?.focus()
                        }}
                        className={`flex items-center w-full px-3 py-2 text-left transition-colors ${
                          isSelected
                            ? 'bg-brand-500/15 text-brand-400'
                            : 'hover:bg-surface-muted/50 text-text-primary'
                        } ${!opt.isCanonical ? 'pl-6' : ''}`}
                      >
                        {opt.isCanonical ? (
                          <span className="font-medium text-sm flex-1">{formatLabelWithCount(opt.name, opt.code)}</span>
                        ) : (
                          <span className="text-xs text-text-secondary flex-1">{formatLabelWithCount(opt.name, opt.code)}</span>
                        )}
                        {shouldShowDeparPill(opt.code) && (
                          <span
                            data-testid="variant-option-depar-pill"
                            className="shrink-0 ml-1.5 inline-flex items-center font-bold uppercase tracking-wider rounded bg-amber-500/15 text-amber-500 dark:text-amber-400 border border-amber-500/30 text-[9px] leading-tight px-1 py-0"
                          >
                            {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
                          </span>
                        )}
                        {isSelected && (
                          <svg className="w-4 h-4 text-brand-400 shrink-0 ml-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
