/**
 * 404 Not Found page — shown for any unmatched route.
 * Friendly, on-brand, with a path back to the app.
 */
import { Link } from 'react-router-dom'
import { BrainCircuit, ArrowLeft } from 'lucide-react'
import { usePageTitle } from '@/hooks/usePageTitle'

export default function NotFoundPage() {
  usePageTitle('Page not found')

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-bg px-6 text-center">
      {/* Brand mark */}
      <div className="w-14 h-14 rounded-2xl bg-accent-subtle flex items-center justify-center mb-6">
        <BrainCircuit size={28} className="text-accent" aria-hidden="true" />
      </div>

      {/* 404 numerals — large, decorative */}
      <p className="text-8xl font-bold text-border select-none mb-2" aria-hidden="true">
        404
      </p>

      <h1 className="text-xl font-semibold text-text-primary mb-2">
        Page not found
      </h1>
      <p className="text-sm text-text-secondary max-w-sm mb-8 leading-relaxed">
        The page you're looking for doesn't exist or has been moved.
        Head back to the app — your documents and chats are waiting.
      </p>

      <Link
        to="/chat"
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl
          bg-accent text-white text-sm font-medium
          hover:bg-accent-hover active:scale-95
          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2
          transition-all duration-150"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Back to Knowly
      </Link>
    </div>
  )
}
