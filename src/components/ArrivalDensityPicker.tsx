import { useTranslation } from 'react-i18next'
import type { ArrivalListDensity } from '@/hooks/useUserPrefs'
import { triggerHaptic } from '@/utils/haptics'

interface ArrivalDensityPickerProps {
  value: ArrivalListDensity
  onChange: (next: ArrivalListDensity) => void
  hapticFeedback?: boolean
}

interface DensityTierPreview {
  id: ArrivalListDensity
  testId: string
  labelKey: string
  defaultLabel: string
  outerPad: string
  rowPad: string
  badgeCls: string
  titleCls: string
  subCls: string
  dividerCls: string
  etaWrapCls: string
  etaPillCls: string
  separator: string
}

const DENSITY_TIERS: DensityTierPreview[] = [
  {
    id: 'cozy',
    testId: 'density-option-cozy',
    labelKey: 'settings.densityCozy',
    defaultLabel: 'Ferah',
    outerPad: 'px-4 py-2.5',
    rowPad: 'gap-3 px-3.5 py-2.5',
    badgeCls: 'px-2.5 py-1.5 min-w-[54px] text-xs rounded-xl',
    titleCls: 'text-xs leading-snug',
    subCls: 'text-xs tracking-wide',
    dividerCls: 'my-2',
    etaWrapCls: 'px-3.5 py-2.5',
    etaPillCls: 'text-xs px-2.5 py-1 min-w-[52px]',
    separator: '  ·  ',
  },
  {
    id: 'comfortable',
    testId: 'density-option-comfortable',
    labelKey: 'settings.densityComfortable',
    defaultLabel: 'Standart',
    outerPad: 'px-2.5 py-2',
    rowPad: 'gap-3 px-3 py-2',
    badgeCls: 'px-2.5 py-1.5 min-w-[50px] text-xs rounded-xl',
    titleCls: 'text-xs leading-snug',
    subCls: 'text-xs tracking-wide',
    dividerCls: 'my-2',
    etaWrapCls: 'px-3 py-2',
    etaPillCls: 'text-xs px-2.5 py-1 min-w-[52px]',
    separator: '  ·  ',
  },
  {
    id: 'compact',
    testId: 'density-option-compact',
    labelKey: 'settings.densityCompact',
    defaultLabel: 'Kompakt',
    outerPad: 'px-1.5 py-1.5',
    rowPad: 'gap-2 px-2 py-1.5',
    badgeCls: 'px-2 py-1 min-w-[44px] text-[11px] rounded-lg',
    titleCls: 'text-[12px] font-medium leading-tight',
    subCls: 'text-[10.5px] leading-tight',
    dividerCls: 'my-1.5',
    etaWrapCls: 'px-2 py-1.5',
    etaPillCls: 'text-[11px] px-2 py-0.5 min-w-[44px]',
    separator: ' · ',
  },
]

function RadioDot({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
        selected ? 'border-brand-500' : 'border-text-muted/60'
      }`}
    >
      {selected && <span className="w-2.5 h-2.5 rounded-full bg-brand-500" />}
    </span>
  )
}

/**
 * Vertical 1:1 scale arrival-row density selector comparing Ferah (cozy),
 * Standart (comfortable), and Kompakt (compact) stop list layouts.
 */
export default function ArrivalDensityPicker({
  value,
  onChange,
  hapticFeedback = true,
}: ArrivalDensityPickerProps) {
  const { t } = useTranslation()
  const minUnit = t('common.min', { defaultValue: 'dk' })
  const deparLabel = t('stops.deparBadge', { defaultValue: 'DEPAR' })

  const select = (next: ArrivalListDensity) => {
    if (next !== value) {
      triggerHaptic('selection', hapticFeedback)
      onChange(next)
    }
  }

  return (
    <div>
      <p id="arrivalListDensity-label" className="text-sm text-text-secondary font-medium">
        {t('settings.arrivalListDensity', { defaultValue: 'Varış Listesi Görünümü' })}
      </p>
      <p className="text-xs text-text-muted mt-0.5 mb-3">
        {t('settings.arrivalListDensityDesc', {
          defaultValue: 'Kompakt görünüm kenar boşluklarını daraltıp küçük ekranlarda daha fazla otobüs sığdırır.',
        })}
      </p>

      <div
        role="radiogroup"
        aria-labelledby="arrivalListDensity-label"
        className="flex flex-col gap-3"
      >
        {DENSITY_TIERS.map((tier) => {
          const selected = value === tier.id
          return (
            <button
              key={tier.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={tier.testId}
              onClick={() => select(tier.id)}
              className={`flex flex-col items-stretch text-left rounded-xl border overflow-hidden transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                selected
                  ? 'border-brand-500 bg-brand-500/10'
                  : 'border-surface-border bg-surface hover:border-text-muted/60'
              }`}
            >
              {/* Tier Header */}
              <div className="px-3 py-2 border-b border-surface-border/70 flex items-center justify-between gap-2">
                <span className={`text-xs font-semibold ${selected ? 'text-text-primary' : 'text-text-secondary'}`}>
                  {t(tier.labelKey, { defaultValue: tier.defaultLabel })}
                </span>
                <RadioDot selected={selected} />
              </div>

              {/* 1:1 Simulated Stop-List Strip with Tier's Real Outer Horizontal Padding */}
              <div
                aria-hidden="true"
                className={`bg-[var(--color-bg)] ${tier.outerPad}`}
              >
                <div className="card flex items-stretch gap-0 p-0 overflow-hidden">
                  <div className={`flex items-center flex-1 min-w-0 ${tier.rowPad}`}>
                    <div
                      style={{ backgroundColor: 'var(--color-warning)' }}
                      className={`text-white font-mono font-bold text-center shrink-0 leading-tight ${tier.badgeCls}`}
                    >
                      15TY
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-text-primary truncate ${tier.titleCls}`}>
                        ÜSKÜDAR &gt; ÜMRANİYE
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                        <p className={`text-text-secondary font-mono truncate ${tier.subCls}`}>
                          {`34 HO 3517${tier.separator}C-1073`}
                        </p>
                        <span className="shrink-0 inline-flex items-center font-bold uppercase tracking-wider rounded bg-amber-500/15 text-amber-500 dark:text-amber-400 border border-amber-500/30 text-[9px] leading-tight px-1 py-0">
                          {deparLabel}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className={`w-px bg-surface-muted shrink-0 ${tier.dividerCls}`} />
                  <div className={`shrink-0 flex items-center justify-center ${tier.etaWrapCls}`}>
                    <span
                      className={`inline-flex items-center justify-center font-bold rounded-full whitespace-nowrap bg-red-500 text-white ${tier.etaPillCls}`}
                    >
                      <span>4 {minUnit}</span>
                      <span className="ml-0.5 opacity-60 text-[10px] leading-none">›</span>
                    </span>
                  </div>
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
