/**
 * Route guards.
 *
 * <RequireAuth>   — redirects to /login if signed out, shows spinner while loading
 * <RequireGuest>  — redirects to /chat if already signed in
 */
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'

/* ── Full-page spinner shown during first auth check ──────────────────────── */
function AuthSkeleton() {
  return (
    <div className="flex h-screen w-full items-center justify-center bg-bg">
      <div className="flex flex-col items-center gap-3">
        <svg
          className="w-7 h-7 animate-spin text-accent"
          viewBox="0 0 24 24" fill="none" aria-label="Loading"
        >
          <circle className="opacity-20" cx="12" cy="12" r="10"
            stroke="currentColor" strokeWidth="3" />
          <path className="opacity-80" fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        <span className="text-xs text-text-tertiary">Loading…</span>
      </div>
    </div>
  )
}

/* ── RequireAuth ─────────────────────────────────────────────────────────── */
export function RequireAuth({ children }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) return <AuthSkeleton />

  if (!user) {
    // Preserve the intended destination so we can redirect back after login
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  return children
}

/* ── RequireGuest ────────────────────────────────────────────────────────── */
export function RequireGuest({ children }) {
  const { user, loading } = useAuth()

  if (loading) return <AuthSkeleton />

  if (user) {
    return <Navigate to="/chat" replace />
  }

  return children
}
