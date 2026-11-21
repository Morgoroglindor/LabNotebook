import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, type User } from './api'

interface AuthState {
  user: User | null
  ready: boolean
  /** 'code' when the account has two-step login and the code is still to be given */
  login: (username: string, password: string, code?: string) => Promise<'ok' | 'code'>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    // A failed check (server restarting, network hiccup) is retried a few times before the login page is shown:
    // only the server saying "nobody" means logged out.
    let alive = true
    const check = async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const r = await api.get<{ user: User | null }>('auth/me/')
          if (alive) setUser(r.user)
          return
        } catch {
          await new Promise(res => setTimeout(res, 600 * (attempt + 1)))
        }
      }
      if (alive) setUser(null)
    }
    check().finally(() => alive && setReady(true))
    return () => { alive = false }
  }, [])

  const login = useCallback(async (username: string, password: string, code?: string) => {
    const r = await api.post<{ user?: User; two_factor?: boolean }>('auth/login/', { username, password, ...(code ? { code } : {}) })
    if (!r.user) return 'code' as const
    await api.get('auth/me/')                        // a new CSRF token comes with the new session
    setUser(r.user)
    return 'ok' as const
  }, [])

  const logout = useCallback(async () => {
    await api.post('auth/logout/')
    await api.get('auth/me/')
    setUser(null)
  }, [])

  return <AuthContext.Provider value={{ user, ready, login, logout }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const a = useContext(AuthContext)
  if (!a) throw new Error('useAuth outside AuthProvider')
  return a
}
