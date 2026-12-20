import { useLocation, useNavigate } from 'react-router-dom'

/** Keep header, AppBar and hardware Back inside the app on direct entry. */
export function useAppBack() {
  const navigate = useNavigate()
  const pathname = useLocation().pathname.replace(/\/+$/, '')

  return () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx
    if (typeof idx === 'number' && idx > 0) {
      navigate(-1)
    } else {
      navigate(pathname.startsWith('/settings/') ? '/settings' : '/', { replace: true })
    }
  }
}
