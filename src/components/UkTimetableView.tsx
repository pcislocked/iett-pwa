import type { ScheduledDeparture } from '@/api/client'
import RingTimetableView from '@/components/RingTimetableView'
import { BUNDLED_ROUTE_RULES, getRouteRule } from '@/utils/routeRulesEngine'

interface UkTimetableViewProps {
  schedule: ScheduledDeparture[] | null
  scheduleError: string | null
  onRetry: () => void
}

const UK_RULE = getRouteRule('UK', BUNDLED_ROUTE_RULES)!

/** Backward-compatible UK wrapper around the declarative RingTimetableView. */
export default function UkTimetableView({
  schedule,
  scheduleError,
  onRetry,
}: UkTimetableViewProps) {
  return (
    <RingTimetableView
      rule={UK_RULE}
      routeCode="UK"
      schedule={schedule}
      scheduleError={scheduleError}
      onRetry={onRetry}
    />
  )
}
