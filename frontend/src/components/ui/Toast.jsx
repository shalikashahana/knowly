import { createContext, useCallback, useContext, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { CheckCircle, XCircle, AlertTriangle, Info, X } from 'lucide-react'

/* ── Context ──────────────────────────────────────────────────────────────── */
const ToastContext = createContext(null)

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const idRef = useRef(0)

  const toast = useCallback(({ title, description, variant = 'default', duration = 4000 }) => {
    const id = ++idRef.current
    setToasts(prev => [...prev, { id, title, description, variant }])
    if (duration > 0) {
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), duration)
    }
    return id
  }, [])

  const dismiss = useCallback(id => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      <ToastViewport toasts={toasts} dismiss={dismiss} />
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}

/* ── Viewport ─────────────────────────────────────────────────────────────── */
function ToastViewport({ toasts, dismiss }) {
  if (toasts.length === 0) return null
  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]"
    >
      {toasts.map(t => (
        <Toast key={t.id} {...t} onDismiss={() => dismiss(t.id)} />
      ))}
    </div>
  )
}

/* ── Single toast ─────────────────────────────────────────────────────────── */
const variantConfig = {
  default: { icon: Info,          iconClass: 'text-info'    },
  success: { icon: CheckCircle,   iconClass: 'text-success' },
  error:   { icon: XCircle,       iconClass: 'text-danger'  },
  warning: { icon: AlertTriangle, iconClass: 'text-warning' },
}

function Toast({ title, description, variant = 'default', onDismiss }) {
  const { icon: Icon, iconClass } = variantConfig[variant] ?? variantConfig.default

  return (
    <div
      role="status"
      className={cn(
        'flex items-start gap-3 w-full',
        'bg-bg-muted border border-border rounded-lg shadow-md px-4 py-3',
        'animate-toast-in'
      )}
    >
      <Icon size={16} className={cn('mt-0.5 shrink-0', iconClass)} aria-hidden="true" />
      <div className="flex-1 min-w-0">
        {title && (
          <p className="text-sm font-medium text-text-primary">{title}</p>
        )}
        {description && (
          <p className="text-xs text-text-secondary mt-0.5">{description}</p>
        )}
      </div>
      <button
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className={cn(
          'shrink-0 text-text-tertiary hover:text-text-primary',
          'transition-colors duration-150 mt-0.5'
        )}
      >
        <X size={14} />
      </button>
    </div>
  )
}
