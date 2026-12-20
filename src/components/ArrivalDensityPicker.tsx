import { useTranslation } from 'react-i18next'
import type { ArrivalListDensity } from '@/hooks/useUserPrefs'
import { triggerHaptic } from '@/utils/haptics'

interface ArrivalDensityPickerProps {
  value: ArrivalListDensity
  onChange: (next: ArrivalListDensity) => void
  hapticFeedback?: boolean
}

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
 * Telegram-style live-rendered selector comparing Standard vs. Compact stop arrival rows.
 */
export default function ArrivalDensityPicker({
  value,
  onChange,
  hapticFeedback = true,
}: ArrivalDensityPickerProps) {
  const { t } = useTranslation()
  const minUnit = t('common.min', { defaultValue: 'dk' })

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
        className="grid grid-cols-2 gap-3"
      >
        {/* ── Comfortable / Standard Preview ─────────────────────────────── */}
        <button
          type="button"
          role="radio"
          aria-checked={value === 'comfortable'}
          data-testid="density-option-comfortable"
          onClick={() => select('comfortable')}
          className={`flex flex-col items-stretch text-left rounded-xl border p-2.5 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            value === 'comfortable'
              ? 'border-brand-500 bg-brand-500/10'
              : 'border-surface-border bg-surface hover:border-text-muted/60'
          }`}
        >
          <div className="h-24 flex flex-col justify-center gap-2 overflow-hidden" aria-hidden="true">
            {[
              { code: '500T', color: 'bg-emerald-600', eta: `1 ${minUnit}`, etaCls: 'bg-red-500 text-white' },
              { code: '15F', color: 'bg-amber-500', eta: `6 ${minUnit}`, etaCls: 'bg-orange-500 text-white' },
            ].map((row) => (
              <div
                key={row.code}
                className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-surface-card border border-surface-border"
              >
                <span className={`${row.color} text-white font-mono font-bold text-[8px] px-1.5 py-1 rounded-md shrink-0`}>
                  {row.code}
                </span>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="h-1.5 w-4/5 rounded-full bg-text-secondary/50" />
                  <div className="h-1 w-3/5 rounded-full bg-text-muted/40" />
                </div>
                <span className={`${row.etaCls} text-[8px] font-bold px-1.5 py-0.5 rounded-full shrink-0`}>
                  {row.eta}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-2 pt-2 border-t border-surface-border/70 flex items-center justify-between gap-2">
            <span className={`text-xs font-semibold ${value === 'comfortable' ? 'text-text-primary' : 'text-text-secondary'}`}>
              {t('settings.densityComfortable', { defaultValue: 'Standart' })}
            </span>
            <RadioDot selected={value === 'comfortable'} />
          </div>
        </button>

        {/* ── Compact Preview ────────────────────────────────────────────── */}
        <button
          type="button"
          role="radio"
          aria-checked={value === 'compact'}
          data-testid="density-option-compact"
          onClick={() => select('compact')}
          className={`flex flex-col items-stretch text-left rounded-xl border p-2.5 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            value === 'compact'
              ? 'border-brand-500 bg-brand-500/10'
              : 'border-surface-border bg-surface hover:border-text-muted/60'
          }`}
        >
          <div className="h-24 flex flex-col justify-center gap-1 overflow-hidden" aria-hidden="true">
            {[
              { code: '97', color: 'bg-emerald-600', eta: `1${minUnit}`, etaCls: 'bg-red-500 text-white' },
              { code: '19F', color: 'bg-amber-500', eta: `4${minUnit}`, etaCls: 'bg-red-500 text-white' },
              { code: '41AT', color: 'bg-sky-500', eta: `31${minUnit}`, etaCls: 'bg-emerald-500 text-white' },
            ].map((row) => (
              <div
                key={row.code}
                className="flex items-center gap-1.5 px-1.5 py-1 rounded bg-surface-card border border-surface-border"
              >
                <span className={`${row.color} text-white font-mono font-bold text-[7.5px] px-1 py-0.5 rounded shrink-0`}>
                  {row.code}
                </span>
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="h-1.5 w-11/12 rounded-full bg-text-secondary/50" />
                  <div className="h-1 w-2/3 rounded-full bg-text-muted/40" />
                </div>
                <span className={`${row.etaCls} text-[7.5px] font-bold px-1 py-0.5 rounded-full shrink-0`}>
                  {row.eta}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-2 pt-2 border-t border-surface-border/70 flex items-center justify-between gap-2">
            <span className={`text-xs font-semibold ${value === 'compact' ? 'text-text-primary' : 'text-text-secondary'}`}>
              {t('settings.densityCompact', { defaultValue: 'Kompakt' })}
            </span>
            <RadioDot selected={value === 'compact'} />
          </div>
        </button>
      </div>
    </div>
  )
}
