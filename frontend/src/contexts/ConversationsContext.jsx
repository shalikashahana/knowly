import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'

const ConversationsContext = createContext(null)

export function ConversationsProvider({ children }) {
  const { user, loading: authLoading } = useAuth()
  const [conversations, setConversations] = useState([])
  const [loading, setLoading] = useState(false)

  const refreshConversations = useCallback(async () => {
    if (authLoading || !user) {
      if (!authLoading) setConversations([])
      return
    }
    setLoading(true)
    try {
      const data = await api.get('/api/conversations')
      setConversations(data.conversations ?? [])
    } catch {
      // Keep existing list on transient error
    } finally {
      setLoading(false)
    }
  }, [authLoading, user])

  useEffect(() => {
    refreshConversations()
  }, [refreshConversations])

  const upsertConversation = useCallback(conv => {
    if (!conv?.id) return
    setConversations(prev => {
      const rest = prev.filter(c => c.id !== conv.id)
      return [conv, ...rest]
    })
  }, [])

  const renameConversation = useCallback(async (id, title) => {
    const data = await api.patch(`/api/conversations/${id}`, { title })
    if (data?.conversation) {
      setConversations(prev =>
        prev.map(c => (c.id === id ? data.conversation : c))
      )
    }
    return data?.conversation
  }, [])

  const deleteConversation = useCallback(async id => {
    await api.delete(`/api/conversations/${id}`)
    setConversations(prev => prev.filter(c => c.id !== id))
  }, [])

  return (
    <ConversationsContext.Provider
      value={{
        conversations,
        loading,
        refreshConversations,
        upsertConversation,
        renameConversation,
        deleteConversation,
      }}
    >
      {children}
    </ConversationsContext.Provider>
  )
}

export function useConversations() {
  const ctx = useContext(ConversationsContext)
  if (!ctx) {
    throw new Error('useConversations must be used within ConversationsProvider')
  }
  return ctx
}
