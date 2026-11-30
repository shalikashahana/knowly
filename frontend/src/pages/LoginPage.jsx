/**
 * /login — Split-layout authentication page.
 *
 * Desktop: brand panel left (40%) | form right (60%)
 * Mobile:  single-column, form only (brand is too heavy for small screens)
 *
 * Features:
 *  - Google sign-in (popup)
 *  - Email sign-in + sign-up with toggle
 *  - Display-name field (sign-up only)
 *  - Friendly, human-readable Firebase error messages
 *  - Loading states on every button
 *  - Redirect to original destination after login (or /chat)
 */
import { useState } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { BrainCircuit, Mail, Lock, User, Chrome, ArrowRight, Sparkles, FileText, PlayCircle, AudioLines } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { Button }  from '@/components/ui/Button'
import { Input }   from '@/components/ui/Input'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { cn } from '@/lib/cn'

/* ── Firebase error → human string ───────────────────────────────────────── */
function friendlyError(code) {
  const map = {
    'auth/invalid-email':              'That doesn\'t look like a valid email.',
    'auth/user-not-found':             'No account found with that email.',
    'auth/wrong-password':             'Incorrect password. Try again.',
    'auth/email-already-in-use':       'An account with this email already exists. Try signing in.',
    'auth/weak-password':              'Password must be at least 6 characters.',
    'auth/too-many-requests':          'Too many attempts. Please wait a moment and try again.',
    'auth/network-request-failed':     'Network error. Check your connection.',
    'auth/popup-closed-by-user':       'Sign-in popup was closed. Please try again.',
    'auth/cancelled-popup-request':    null,   // suppress; user clicked twice
    'auth/invalid-credential':         'Email or password is incorrect.',
  }
  return map[code] ?? 'Something went wrong. Please try again.'
}

/* ── Brand panel (desktop left column) ───────────────────────────────────── */
function BrandPanel() {
  const features = [
    { icon: FileText, text: 'Source-cited answers from your PDFs and notes' },
    { icon: PlayCircle, text: 'Curated YouTube tutorials matched to your question' },
    { icon: AudioLines, text: 'Real-time voice conversation with LiveKit' },
  ]

  return (
    <div className="hidden lg:flex flex-col justify-between h-full px-12 py-10
      bg-gradient-to-br from-accent/10 via-bg-muted to-bg-muted
      border-r border-border">

      {/* Logo */}
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-accent-subtle border border-accent/20 flex items-center justify-center">
          <BrainCircuit size={18} className="text-accent" />
        </div>
        <span className="text-lg font-semibold text-text-primary tracking-tight">Knowly</span>
      </div>

      {/* Tagline + product preview + features */}
      <div className="space-y-7 max-w-sm">
        <div>
          <h1 className="text-3xl font-bold text-text-primary tracking-tight leading-tight">
            Your documents,<br />
            <span className="text-accent">answered.</span>
          </h1>
          <p className="mt-3 text-sm text-text-secondary leading-relaxed">
            Upload PDFs, Markdown, or notes and ask in plain English.
            Every answer cites exact passages and surfaces relevant tutorials.
          </p>
        </div>

        {/* Mini product preview card */}
        <div className="rounded-xl border border-border bg-bg/90 p-3.5 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between text-2xs text-text-tertiary">
            <span className="font-medium text-text-primary">How does HNSW indexing work?</span>
            <span className="font-mono text-accent">RAG</span>
          </div>
          <p className="text-xs text-text-secondary leading-relaxed">
            HNSW builds a multi-layer proximity graph so vector similarity queries run in logarithmic time <span className="text-accent font-medium">[1]</span>.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent-subtle text-accent text-2xs font-medium border border-accent/20">
              <FileText size={10} />
              [1] vector-notes.pdf
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-bg-muted text-text-secondary text-2xs border border-border">
              <PlayCircle size={10} />
              3 tutorials
            </span>
          </div>
        </div>

        <ul className="space-y-2.5">
          {features.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-2.5 text-xs text-text-secondary">
              <Icon size={14} className="text-accent shrink-0" aria-hidden="true" />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Footer */}
      <p className="text-xs text-text-tertiary">
        © {new Date().getFullYear()} Knowly
      </p>
    </div>
  )
}

/* ── Main page ────────────────────────────────────────────────────────────── */
export default function LoginPage() {
  const navigate  = useNavigate()
  const location  = useLocation()
  const from      = location.state?.from?.pathname ?? '/chat'

  const { signInGoogle, signInEmail, signUpEmail } = useAuth()
  usePageTitle('Sign in')

  // Form state
  const [mode,        setMode]        = useState('signin')   // 'signin' | 'signup'
  const [email,       setEmail]       = useState('')
  const [password,    setPassword]    = useState('')
  const [name,        setName]        = useState('')
  const [error,       setError]       = useState(null)
  const [loadingG,    setLoadingG]    = useState(false)
  const [loadingForm, setLoadingForm] = useState(false)

  const isSignUp = mode === 'signup'

  const clearError = () => setError(null)

  /* ── Google ─────────────────────────────────────────────────────────────── */
  const handleGoogle = async () => {
    setLoadingG(true)
    clearError()
    try {
      await signInGoogle()
      navigate(from, { replace: true })
    } catch (e) {
      const msg = friendlyError(e.code)
      if (msg) setError(msg)
    } finally {
      setLoadingG(false)
    }
  }

  /* ── Email form ─────────────────────────────────────────────────────────── */
  const handleSubmit = async e => {
    e.preventDefault()
    setLoadingForm(true)
    clearError()
    try {
      if (isSignUp) {
        await signUpEmail(email, password, name)
      } else {
        await signInEmail(email, password)
      }
      navigate(from, { replace: true })
    } catch (e) {
      setError(friendlyError(e.code))
    } finally {
      setLoadingForm(false)
    }
  }

  /* ── Toggle sign-in ↔ sign-up ───────────────────────────────────────────── */
  const toggleMode = () => {
    setMode(m => m === 'signin' ? 'signup' : 'signin')
    clearError()
  }

  return (
    <div className="min-h-screen flex bg-bg">
      {/* Left — brand (desktop only) */}
      <div className="w-[42%] shrink-0">
        <BrandPanel />
      </div>

      {/* Right — form */}
      <div className="flex-1 flex flex-col">
        {/* Top bar: logo (mobile only) + theme toggle */}
        <div className="flex items-center justify-between px-6 py-4 lg:justify-end">
          <div className="flex items-center gap-2 lg:hidden">
            <BrainCircuit size={20} className="text-accent" />
            <span className="font-bold text-sm text-text-primary">Knowly</span>
          </div>
          <ThemeToggle />
        </div>

        {/* Form centred vertically */}
        <div className="flex-1 flex items-center justify-center px-6 pb-12">
          <div className="w-full max-w-sm animate-fade-in">

            {/* Heading */}
            <div className="mb-7">
              <h2 className="text-2xl font-bold text-text-primary">
                {isSignUp ? 'Create your account' : 'Welcome back'}
              </h2>
              <p className="text-sm text-text-secondary mt-1">
                {isSignUp
                  ? 'Start for free — no credit card required.'
                  : 'Sign in to continue to Knowly.'}
              </p>
            </div>

            {/* Google */}
            <Button
              variant="secondary"
              size="md"
              className="w-full"
              loading={loadingG}
              onClick={handleGoogle}
              leftIcon={<GoogleIcon />}
            >
              Continue with Google
            </Button>

            {/* Divider */}
            <div className="flex items-center gap-3 my-5">
              <div className="flex-1 h-px bg-border" />
              <span className="text-xs text-text-tertiary select-none">or</span>
              <div className="flex-1 h-px bg-border" />
            </div>

            {/* Email form */}
            <form onSubmit={handleSubmit} className="space-y-3" noValidate>
              {isSignUp && (
                <Input
                  label="Full name"
                  type="text"
                  placeholder="Alice Smith"
                  value={name}
                  onChange={e => { setName(e.target.value); clearError() }}
                  leftAddon={<User size={14} />}
                  autoComplete="name"
                  required
                />
              )}

              <Input
                label="Email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={e => { setEmail(e.target.value); clearError() }}
                leftAddon={<Mail size={14} />}
                autoComplete={isSignUp ? 'email' : 'username'}
                required
              />

              <Input
                label="Password"
                type="password"
                placeholder={isSignUp ? 'At least 6 characters' : '••••••••'}
                value={password}
                onChange={e => { setPassword(e.target.value); clearError() }}
                leftAddon={<Lock size={14} />}
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                hint={isSignUp ? undefined : undefined}
                required
              />

              {/* Error banner */}
              {error && (
                <div
                  role="alert"
                  className={cn(
                    'flex items-start gap-2 rounded-md px-3 py-2.5',
                    'bg-danger/8 border border-danger/20 text-danger text-xs leading-relaxed'
                  )}
                >
                  <span className="mt-0.5 shrink-0">⚠</span>
                  {error}
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="md"
                className="w-full mt-1"
                loading={loadingForm}
                rightIcon={!loadingForm ? <ArrowRight size={15} /> : undefined}
              >
                {isSignUp ? 'Create account' : 'Sign in'}
              </Button>
            </form>

            {/* Toggle */}
            <p className="text-center text-xs text-text-tertiary mt-5">
              {isSignUp ? 'Already have an account?' : "Don't have an account?"}{' '}
              <button
                type="button"
                onClick={toggleMode}
                className="text-accent font-medium hover:underline focus-visible:outline-none
                  focus-visible:ring-2 focus-visible:ring-accent rounded"
              >
                {isSignUp ? 'Sign in' : 'Sign up'}
              </button>
            </p>

            {/* Legal */}
            <p className="text-center text-2xs text-text-disabled mt-4 leading-relaxed">
              By continuing you agree to our{' '}
              <span className="underline cursor-pointer">Terms</span>{' '}
              and{' '}
              <span className="underline cursor-pointer">Privacy Policy</span>.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ── Google brand icon (SVG, not lucide) ──────────────────────────────────── */
function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20H24v8h11.3C33.6 33.4 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.5 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20c11 0 19.7-8 19.7-20 0-1.3-.1-2.7-.1-4z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 15.1 18.9 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.5 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-1.9 13.5-5.1l-6.2-5.2C29.3 35.4 26.8 36 24 36c-5.2 0-9.6-3.4-11.3-8.1l-6.6 5.1C9.7 39.8 16.3 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20H24v8h11.3c-.9 2.6-2.6 4.8-4.9 6.3l6.2 5.2C40.1 36.1 44 30.5 44 24c0-1.3-.1-2.7-.4-4z"/>
    </svg>
  )
}
