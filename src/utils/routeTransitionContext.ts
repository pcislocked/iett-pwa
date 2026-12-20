import { createContext, useContext } from 'react'

/**
 * True inside an exiting route subtree rendered during animated transitions in `App.tsx`,
 * allowing pages like `SettingsPage` to skip consuming shared session return context.
 */
export const RouteTransitionContext = createContext<boolean>(false)

export function useIsExitingRoute(): boolean {
  return useContext(RouteTransitionContext)
}
