import './PeriodPager.css'

export interface PeriodPagerProps {
  label: string
  currentLabel: string
  isCurrent: boolean
  prevLabel: string
  nextLabel: string
  prevTitle?: string
  nextTitle?: string
  prevDisabled?: boolean
  nextDisabled?: boolean
  onPrev: () => void
  onCurrent: () => void
  onNext: () => void
}

/** Fixed-position date/period pager: [ ‹ ] [ current ] [ › ] so repeated clicks never shift. */
export function PeriodPager({
  label,
  currentLabel,
  isCurrent,
  prevLabel,
  nextLabel,
  prevTitle,
  nextTitle,
  prevDisabled,
  nextDisabled,
  onPrev,
  onCurrent,
  onNext
}: PeriodPagerProps) {
  return (
    <div className="pager" role="group" aria-label={label}>
      <button className="secondary icon" aria-label={prevLabel} title={prevTitle} disabled={prevDisabled} onClick={onPrev}>
        ‹
      </button>
      <button className="secondary" disabled={isCurrent} onClick={onCurrent}>
        {currentLabel}
      </button>
      <button className="secondary icon" aria-label={nextLabel} title={nextTitle} disabled={nextDisabled} onClick={onNext}>
        ›
      </button>
    </div>
  )
}
