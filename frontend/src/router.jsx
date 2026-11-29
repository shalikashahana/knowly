import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AppLayout }   from '@/components/layout/AppLayout'
import { RequireAuth, RequireGuest } from '@/components/auth/RouteGuards'
import LoginPage     from '@/pages/LoginPage'
import ChatPage      from '@/pages/ChatPage'
import DocumentsPage from '@/pages/DocumentsPage'
import NotFoundPage  from '@/pages/NotFoundPage'

export default function AppRouter() {
  return (
    <BrowserRouter
      future={{
        v7_startTransition: true,
        v7_relativeSplatPath: true,
      }}
    >
      <Routes>
        {/* ── Public ─────────────────────────────────────────────────────── */}
        <Route
          path="/login"
          element={
            <RequireGuest>
              <LoginPage />
            </RequireGuest>
          }
        />

        {/* ── Protected ──────────────────────────────────────────────────── */}
        <Route
          path="/chat"
          element={
            <RequireAuth>
              <AppLayout>
                <ChatPage />
              </AppLayout>
            </RequireAuth>
          }
        />

        <Route
          path="/chat/:id"
          element={
            <RequireAuth>
              <AppLayout>
                <ChatPage />
              </AppLayout>
            </RequireAuth>
          }
        />

        <Route
          path="/documents"
          element={
            <RequireAuth>
              <AppLayout>
                <DocumentsPage />
              </AppLayout>
            </RequireAuth>
          }
        />

        {/* ── Root & Fallback ────────────────────────────────────────────── */}
        <Route path="/" element={<Navigate to="/chat" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  )
}
