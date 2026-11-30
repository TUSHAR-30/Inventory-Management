import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { LOGIN_REQUIRED_EVENT, authApi } from '../api'

interface AuthValue {
  loading: boolean
  owner: boolean // logged in as the shop owner on this device
  setupNeeded: boolean // no owner password chosen yet
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

/** Who is using the app: the owner (logged in) or a customer (not). The real
 *  checks are on the server; this only decides which screens to show. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState({ loading: true, owner: false, setupNeeded: false })

  const refresh = useCallback(async () => {
    try {
      const s = await authApi.status()
      setState({ loading: false, owner: s.owner, setupNeeded: s.setup_needed })
    } catch {
      setState((prev) => ({ ...prev, loading: false }))
    }
  }, [])

  useEffect(() => {
    authApi.status()
      .then((s) => setState({ loading: false, owner: s.owner, setupNeeded: s.setup_needed }))
      .catch(() => setState((prev) => ({ ...prev, loading: false })))
  }, [])

  // Any owner request answered "please log in" (login expired, password
  // changed on another phone): show the login screen.
  useEffect(() => {
    const onLoginRequired = () => setState((prev) => ({ ...prev, owner: false }))
    window.addEventListener(LOGIN_REQUIRED_EVENT, onLoginRequired)
    return () => window.removeEventListener(LOGIN_REQUIRED_EVENT, onLoginRequired)
  }, [])

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => {})
    setState((prev) => ({ ...prev, owner: false }))
  }, [])

  const value = useMemo(() => ({ ...state, refresh, logout }), [state, refresh, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>')
  return context
}
