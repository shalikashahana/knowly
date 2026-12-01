import { useState, useEffect, useRef, useMemo } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  MessageSquare, FileText, PanelLeftClose,
  PanelLeft, Plus, X, BrainCircuit,
  LogOut, Moon, Sun, ChevronUp,
  Pencil, Trash2, Check,
  AlertCircle, Loader2,
} from 'lucide-react'
import { API_CONFIG_ERROR, isServerWaking, subscribeServerWaking } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useTheme } from '@/hooks/useTheme'
import { useAuth } from '@/contexts/AuthContext'
import { useConversations } from '@/contexts/ConversationsContext'
import { useToast } from '../ui/Toast'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'

/* ── Navigation items ─────────────────────────────────────────────────────── */
const NAV_ITEMS = [
  { to: '/chat',      icon: MessageSquare, label: 'Chat'      },
  { to: '/documents', icon: FileText,      label: 'Documents' },
]

/* ── Date grouping helper ─────────────────────────────────────────────────── */
function groupConversations(conversations) {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfYesterday = new Date(startOfToday)
  startOfYesterday.setDate(startOfYesterday.getDate() - 1)
  const startOf7Days = new Date(startOfToday)
  startOf7Days.setDate(startOf7Days.getDate() - 7)

  const groups = {
    Today: [],
    Yesterday: [],
    'Previous 7 days': [],
    Older: [],
  }

  for (const conv of conversations) {
    const dt = new Date(conv.updated_at || conv.created_at)
    if (dt >= startOfToday) groups.Today.push(conv)
    else if (dt >= startOfYesterday) groups.Yesterday.push(conv)
    else if (dt >= startOf7Days) groups['Previous 7 days'].push(conv)
    else groups.Older.push(conv)
  }

  return Object.entries(groups).filter(([, list]) => list.length > 0)
}

/* ── AppLayout ────────────────────────────────────────────────────────────── */
export function AppLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileOpen,  setMobileOpen]  = useState(false)
  const [serverWaking, setServerWaking] = useState(() => isServerWaking())
  const location = useLocation()

  useEffect(() => {
    return subscribeServerWaking(setServerWaking)
  }, [])

  useEffect(() => { setMobileOpen(false) }, [location.pathname])

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const handler = e => { if (e.matches) setMobileOpen(false) }
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  return (
    <div className="flex h-screen w-full overflow-hidden bg-bg">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-bg/70 backdrop-blur-sm md:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <Sidebar
        open={sidebarOpen}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
      />

      <div className="flex flex-col flex-1 min-w-0">
        <TopBar
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(o => !o)}
          onOpenMobile={() => setMobileOpen(true)}
        />
        {API_CONFIG_ERROR && (
          <div
            role="alert"
            className="flex items-center gap-2 px-4 py-2 bg-danger/10 border-b border-danger/20 text-xs text-danger shrink-0"
          >
            <AlertCircle size={14} className="shrink-0" />
            <span>{API_CONFIG_ERROR}</span>
          </div>
        )}
        {!API_CONFIG_ERROR && serverWaking && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 px-4 py-1.5 bg-accent-subtle border-b border-accent/20 text-xs text-accent shrink-0"
          >
            <Loader2 size={13} className="animate-spin shrink-0" />
            <span>Waking up the server, please wait…</span>
          </div>
        )}
        <main className="flex-1 overflow-hidden flex flex-col">{children}</main>
      </div>
    </div>
  )
}

/* ── Sidebar ──────────────────────────────────────────────────────────────── */
function Sidebar({ open, mobileOpen, onMobileClose }) {
  return (
    <>
      <aside
        aria-label="Main navigation"
        className={cn(
          'hidden md:flex flex-col h-full',
          'bg-bg-muted border-r border-border',
          'sidebar-transition overflow-hidden shrink-0',
          open ? 'w-[260px]' : 'w-[52px]'
        )}
      >
        <SidebarContents open={open} />
      </aside>

      <aside
        aria-label="Main navigation"
        className={cn(
          'fixed inset-y-0 left-0 z-40 md:hidden flex flex-col w-[260px]',
          'bg-bg-muted border-r border-border shadow-lg sidebar-transition',
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex items-center justify-between px-4 h-[52px] border-b border-border shrink-0">
          <Logo />
          <button
            onClick={onMobileClose}
            aria-label="Close navigation"
            className="text-text-tertiary hover:text-text-primary transition-colors"
          >
            <X size={18} />
          </button>
        </div>
        <SidebarContents open={true} />
      </aside>
    </>
  )
}

/* ── Sidebar contents ─────────────────────────────────────────────────────── */
function SidebarContents({ open }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { toast } = useToast()
  const { conversations, renameConversation, deleteConversation } = useConversations()

  const [editingId, setEditingId] = useState(null)
  const [editTitle, setEditTitle] = useState('')
  const [convToDelete, setConvToDelete] = useState(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const grouped = useMemo(() => groupConversations(conversations), [conversations])

  const startRename = (conv, e) => {
    e.preventDefault()
    e.stopPropagation()
    setEditingId(conv.id)
    setEditTitle(conv.title || 'New chat')
  }

  const commitRename = async id => {
    const trimmed = editTitle.trim()
    setEditingId(null)
    if (!trimmed) return
    try {
      await renameConversation(id, trimmed)
    } catch (err) {
      toast({ title: 'Rename failed', description: err.message, variant: 'error' })
    }
  }

  const confirmDelete = async () => {
    if (!convToDelete) return
    setIsDeleting(true)
    try {
      await deleteConversation(convToDelete.id)
      if (location.pathname === `/chat/${convToDelete.id}`) {
        navigate('/chat', { replace: true })
      }
      setConvToDelete(null)
    } catch (err) {
      toast({ title: 'Delete failed', description: err.message, variant: 'error' })
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      {/* Logo row — desktop only */}
      <div className={cn(
        'hidden md:flex items-center gap-2 px-4 h-[52px]',
        'border-b border-border shrink-0',
        !open && 'justify-center px-0'
      )}>
        <BrainCircuit size={20} className="text-accent shrink-0" aria-hidden="true" />
        {open && (
          <span className="font-semibold text-sm text-text-primary tracking-tight">Knowly</span>
        )}
      </div>

      {/* New chat */}
      <div className={cn('px-3 pt-3 shrink-0', !open && 'flex justify-center px-1')}>
        <Button
          variant="secondary" size="sm"
          leftIcon={!open ? undefined : <Plus size={14} />}
          iconOnly={!open}
          className={open ? 'w-full justify-start' : ''}
          aria-label="New chat"
          onClick={() => navigate('/chat')}
        >
          {open ? 'New chat' : <Plus size={14} />}
        </Button>
      </div>

      {/* Primary nav */}
      <nav className={cn('flex flex-col gap-0.5 px-2 mt-2 shrink-0', !open && 'items-center px-1')}>
        {NAV_ITEMS.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/chat'}
            aria-label={label}
            className={({ isActive }) => cn(
              'flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm font-medium',
              'transition-all duration-150',
              isActive
                ? 'bg-accent-subtle text-accent'
                : 'text-text-secondary hover:bg-bg-subtle hover:text-text-primary',
              !open && 'justify-center px-0 w-9 h-9'
            )}
          >
            <Icon size={16} className="shrink-0" aria-hidden="true" />
            {open && <span>{label}</span>}
          </NavLink>
        ))}
      </nav>

      {/* Conversation history (expanded sidebar only) */}
      <div className="flex-1 overflow-y-auto px-2 mt-4 space-y-4">
        {open && grouped.map(([groupLabel, items]) => (
          <div key={groupLabel}>
            <p className="px-2.5 mb-1 text-2xs font-semibold uppercase tracking-wider text-text-tertiary">
              {groupLabel}
            </p>
            <div className="space-y-0.5">
              {items.map(conv => {
                const active = location.pathname === `/chat/${conv.id}`
                const isEditing = editingId === conv.id

                if (isEditing) {
                  return (
                    <div key={conv.id} className="flex items-center gap-1 px-2 py-1">
                      <input
                        autoFocus
                        value={editTitle}
                        onChange={e => setEditTitle(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') commitRename(conv.id)
                          if (e.key === 'Escape') setEditingId(null)
                        }}
                        onBlur={() => commitRename(conv.id)}
                        className="flex-1 min-w-0 h-7 px-2 text-xs rounded bg-bg border border-accent text-text-primary focus:outline-none"
                      />
                      <button
                        type="button"
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => commitRename(conv.id)}
                        aria-label="Save title"
                        className="p-1 text-accent hover:text-accent-hover"
                      >
                        <Check size={13} />
                      </button>
                    </div>
                  )
                }

                return (
                  <NavLink
                    key={conv.id}
                    to={`/chat/${conv.id}`}
                    className={cn(
                      'group flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs',
                      'transition-colors duration-150',
                      active
                        ? 'bg-accent-subtle text-accent font-medium'
                        : 'text-text-secondary hover:bg-bg-subtle hover:text-text-primary'
                    )}
                  >
                    <span className="flex-1 truncate">{conv.title || 'New chat'}</span>
                    <span className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={e => startRename(conv, e)}
                        aria-label="Rename conversation"
                        className="p-1 rounded hover:bg-bg text-text-tertiary hover:text-text-primary"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={e => {
                          e.preventDefault()
                          e.stopPropagation()
                          setConvToDelete(conv)
                        }}
                        aria-label="Delete conversation"
                        className="p-1 rounded hover:bg-bg text-text-tertiary hover:text-danger"
                      >
                        <Trash2 size={12} />
                      </button>
                    </span>
                  </NavLink>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      {/* User area */}
      <UserMenu open={open} />

      {/* Delete conversation modal */}
      <Modal
        open={!!convToDelete}
        onClose={() => !isDeleting && setConvToDelete(null)}
        title="Delete chat?"
        description={`This will permanently delete "${convToDelete?.title || 'this chat'}" and all of its messages.`}
        size="sm"
      >
        <Modal.Footer className="px-0 pb-0 pt-3 border-t-0">
          <Button variant="ghost" size="sm" disabled={isDeleting} onClick={() => setConvToDelete(null)}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" loading={isDeleting} onClick={confirmDelete}>
            Delete
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  )
}

/* ── UserMenu ─────────────────────────────────────────────────────────────── */
function UserMenu({ open }) {
  const { user, signOut } = useAuth()
  const { isDark, toggle } = useTheme()
  const [menuOpen, setMenuOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    const handler = e => {
      if (ref.current && !ref.current.contains(e.target)) setMenuOpen(false)
    }
    if (menuOpen) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [menuOpen])

  useEffect(() => {
    const handler = e => { if (e.key === 'Escape') setMenuOpen(false) }
    if (menuOpen) document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [menuOpen])

  const displayName = user?.displayName ?? user?.email?.split('@')[0] ?? 'Account'
  const email       = user?.email ?? ''
  const photoURL    = user?.photoURL ?? null

  return (
    <div ref={ref} className="relative border-t border-border shrink-0">
      <button
        onClick={() => setMenuOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className={cn(
          'w-full flex items-center gap-2.5 px-3 py-3',
          'hover:bg-bg-subtle transition-colors duration-150 group',
          !open && 'justify-center'
        )}
      >
        <Avatar src={photoURL} name={displayName} size="sm" className="shrink-0" />
        {open && (
          <>
            <div className="flex-1 min-w-0 text-left">
              <p className="text-xs font-medium text-text-primary truncate">{displayName}</p>
              <p className="text-2xs text-text-tertiary truncate">{email}</p>
            </div>
            <ChevronUp
              size={13}
              className={cn(
                'text-text-tertiary transition-transform duration-150 shrink-0',
                menuOpen ? 'rotate-0' : 'rotate-180'
              )}
            />
          </>
        )}
      </button>

      {menuOpen && (
        <div
          role="menu"
          className={cn(
            'absolute bottom-full left-2 right-2 mb-1 py-1',
            'bg-bg-muted border border-border rounded-lg shadow-md',
            'animate-fade-in z-50'
          )}
        >
          <button
            role="menuitem"
            onClick={() => { toggle(); setMenuOpen(false) }}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-sm
              text-text-secondary hover:bg-bg-subtle hover:text-text-primary
              transition-colors duration-150"
          >
            {isDark ? <Sun size={14} className="shrink-0" /> : <Moon size={14} className="shrink-0" />}
            {isDark ? 'Light theme' : 'Dark theme'}
          </button>

          <div className="my-1 h-px bg-border mx-2" />

          <button
            role="menuitem"
            onClick={async () => { setMenuOpen(false); await signOut() }}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-sm
              text-danger hover:bg-danger/8 transition-colors duration-150"
          >
            <LogOut size={14} className="shrink-0" />
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

/* ── TopBar ───────────────────────────────────────────────────────────────── */
function TopBar({ sidebarOpen, onToggleSidebar, onOpenMobile }) {
  return (
    <header className={cn(
      'flex items-center gap-2 px-4 h-[52px] shrink-0',
      'border-b border-border bg-bg/80 backdrop-blur-sm',
    )}>
      <Button variant="ghost" size="sm" iconOnly
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
        className="hidden md:flex">
        {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeft size={16} />}
      </Button>

      <Button variant="ghost" size="sm" iconOnly
        onClick={onOpenMobile}
        aria-label="Open navigation"
        className="md:hidden">
        <PanelLeft size={16} />
      </Button>

      <span className="flex-1" />
    </header>
  )
}

/* ── Logo ─────────────────────────────────────────────────────────────────── */
function Logo() {
  return (
    <div className="flex items-center gap-2">
      <BrainCircuit size={20} className="text-accent" aria-hidden="true" />
      <span className="font-semibold text-sm text-text-primary tracking-tight">Knowly</span>
    </div>
  )
}
