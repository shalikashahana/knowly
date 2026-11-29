/**
 * AuthContext — single source of truth for authentication state.
 *
 * Provides:
 *   user        – Firebase User object (or null)
 *   loading     – true while onAuthStateChanged fires for the first time
 *   signInGoogle()
 *   signInEmail(email, password)
 *   signUpEmail(email, password, displayName)
 *   signOut()
 *   getToken()  – returns a fresh Firebase ID token (used by api client)
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react'
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut as firebaseSignOut,
} from 'firebase/auth'
import { auth, googleProvider } from '@/lib/firebase'

/* ── Context ──────────────────────────────────────────────────────────────── */
const AuthContext = createContext(null)

/* ── Provider ─────────────────────────────────────────────────────────────── */
export function AuthProvider({ children }) {
  const [user,    setUser]    = useState(null)
  const [loading, setLoading] = useState(true)   // spinner on first load

  // Subscribe once; unsubscribes on unmount
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, firebaseUser => {
      setUser(firebaseUser)
      setLoading(false)
    })
    return unsub
  }, [])

  /* ── Actions ──────────────────────────────────────────────────────────────── */

  const signInGoogle = useCallback(async () => {
    // Popup is better UX than redirect for a web app
    await signInWithPopup(auth, googleProvider)
  }, [])

  const signInEmail = useCallback(async (email, password) => {
    await signInWithEmailAndPassword(auth, email, password)
  }, [])

  const signUpEmail = useCallback(async (email, password, displayName) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password)
    if (displayName) {
      await updateProfile(cred.user, { displayName })
    }
  }, [])

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth)
  }, [])

  /**
   * Always returns a fresh token (Firebase auto-refreshes when <5 min left).
   * Pass forceRefresh=true after a 401 to force a new token from Firebase.
   */
  const getToken = useCallback(async (forceRefresh = false) => {
    // Wait for Firebase Auth to finish restoring persisted session if needed
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady()
    }
    if (!auth.currentUser) return null
    return auth.currentUser.getIdToken(forceRefresh)
  }, [])

  return (
    <AuthContext.Provider
      value={{ user, loading, signInGoogle, signInEmail, signUpEmail, signOut, getToken }}
    >
      {children}
    </AuthContext.Provider>
  )
}

/* ── Hook ─────────────────────────────────────────────────────────────────── */
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
