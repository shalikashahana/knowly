import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from '@/hooks/useTheme'
import { ToastProvider } from '@/components/ui/Toast'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { ConversationsProvider } from '@/contexts/ConversationsContext'
import { setTokenGetter } from '@/lib/api'
import AppRouter from '@/router'
import './index.css'

/**
 * Bridges AuthContext → api client.
 * Rendered inside AuthProvider so useAuth() is available.
 */
function ApiTokenBridge({ children }) {
  const { getToken } = useAuth()
  setTokenGetter(getToken)
  return children
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <ApiTokenBridge>
            <ConversationsProvider>
              <AppRouter />
            </ConversationsProvider>
          </ApiTokenBridge>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  </StrictMode>
)
