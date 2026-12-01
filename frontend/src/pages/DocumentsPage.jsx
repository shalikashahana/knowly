import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  FilePlus2,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { usePageTitle } from '@/hooks/usePageTitle'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { useToast } from '@/components/ui/Toast'

const ALLOWED_EXTS = ['.pdf', '.txt', '.md']
const MAX_SIZE_BYTES = 10 * 1024 * 1024 // 10 MB

function formatDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function StatusBadge({ status }) {
  const styles = {
    ready: 'bg-success/10 text-success border-success/20',
    processing: 'bg-accent-subtle text-accent border-accent/20',
    failed: 'bg-danger/10 text-danger border-danger/20',
  }
  const label = {
    ready: 'Ready',
    processing: 'Processing',
    failed: 'Failed',
  }[status] ?? status

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-medium border',
        styles[status] ?? 'bg-bg-subtle text-text-secondary border-border'
      )}
    >
      {status === 'ready' && <CheckCircle2 size={10} aria-hidden="true" />}
      {status === 'processing' && <Loader2 size={10} className="animate-spin" aria-hidden="true" />}
      {status === 'failed' && <AlertCircle size={10} aria-hidden="true" />}
      {label}
    </span>
  )
}

export default function DocumentsPage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const fileInputRef = useRef(null)
  const prevStatusesRef = useRef(new Map())
  usePageTitle('Documents')

  const [documents, setDocuments] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [isDragging, setIsDragging] = useState(false)

  // Upload state: { status: 'idle' | 'uploading' | 'processing' | 'ready' | 'failed', fileName, progress, error }
  const [uploadState, setUploadState] = useState({
    status: 'idle',
    fileName: '',
    progress: 0,
    error: null,
  })

  // Delete confirmation modal state
  const [docToDelete, setDocToDelete] = useState(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const syncDocuments = useCallback(
    (nextDocs, notifyTransitions = false) => {
      if (notifyTransitions) {
        for (const doc of nextDocs) {
          const prevStatus = prevStatusesRef.current.get(doc.id)
          if (prevStatus === 'processing' && doc.status === 'ready') {
            toast({
              title: 'Document indexed',
              description: `${doc.title || doc.file_name} (${doc.chunk_count ?? 0} chunks) is ready.`,
              variant: 'success',
            })
          } else if (prevStatus === 'processing' && doc.status === 'failed') {
            toast({
              title: 'Processing failed',
              description: doc.error_message || `${doc.title || doc.file_name} could not be processed.`,
              variant: 'error',
            })
          }
        }
      }
      const nextMap = new Map()
      for (const doc of nextDocs) {
        nextMap.set(doc.id, doc.status)
      }
      prevStatusesRef.current = nextMap
      setDocuments(nextDocs)
    },
    [toast]
  )

  const fetchDocuments = useCallback(
    async ({ notifyTransitions = false, silent = false } = {}) => {
      try {
        const data = await api.get('/api/documents')
        syncDocuments(data.documents ?? [], notifyTransitions)
      } catch (err) {
        if (!silent) {
          toast({
            title: 'Could not load documents',
            description: err.message,
            variant: 'error',
          })
        }
      } finally {
        setIsLoading(false)
      }
    },
    [syncDocuments, toast]
  )

  useEffect(() => {
    fetchDocuments()
  }, [fetchDocuments])

  const hasProcessing = documents.some(d => d.status === 'processing')

  useEffect(() => {
    if (!hasProcessing) return undefined
    const timer = setInterval(() => {
      fetchDocuments({ notifyTransitions: true, silent: true })
    }, 2500)
    return () => clearInterval(timer)
  }, [hasProcessing, fetchDocuments])

  const handleFile = async file => {
    if (!file) return

    const ext = '.' + file.name.split('.').pop().toLowerCase()
    if (!ALLOWED_EXTS.includes(ext)) {
      const msg = `Unsupported file type "${ext}". Please upload a PDF, TXT, or MD file.`
      setUploadState({ status: 'failed', fileName: file.name, progress: 0, error: msg })
      toast({ title: 'Invalid file type', description: msg, variant: 'error' })
      return
    }

    if (file.size === 0) {
      const msg = 'The selected file is empty.'
      setUploadState({ status: 'failed', fileName: file.name, progress: 0, error: msg })
      toast({ title: 'Empty file', description: msg, variant: 'error' })
      return
    }

    if (file.size > MAX_SIZE_BYTES) {
      const msg = 'File exceeds the 10 MB limit.'
      setUploadState({ status: 'failed', fileName: file.name, progress: 0, error: msg })
      toast({ title: 'File too large', description: msg, variant: 'error' })
      return
    }

    const formData = new FormData()
    formData.append('file', file)

    setUploadState({ status: 'uploading', fileName: file.name, progress: 0, error: null })

    try {
      const res = await api.upload('/api/documents', formData, pct => {
        if (pct >= 100) {
          setUploadState(s => ({ ...s, status: 'processing', progress: 100 }))
        } else {
          setUploadState(s => ({ ...s, status: 'uploading', progress: pct }))
        }
      })

      const uploadedDoc = res.document
      if (uploadedDoc?.status === 'ready') {
        setUploadState({ status: 'ready', fileName: file.name, progress: 100, error: null })
        toast({
          title: 'Document indexed',
          description: `${file.name} (${uploadedDoc.chunk_count ?? 0} chunks) is ready.`,
          variant: 'success',
        })
      } else {
        setUploadState({ status: 'idle', fileName: '', progress: 0, error: null })
        toast({
          title: 'Processing started',
          description: `${file.name} is being indexed in the background.`,
          variant: 'default',
        })
      }
      await fetchDocuments({ notifyTransitions: true })
    } catch (err) {
      setUploadState({
        status: 'failed',
        fileName: file.name,
        progress: 0,
        error: err.message || 'Upload failed.',
      })
      toast({
        title: 'Upload failed',
        description: err.message,
        variant: 'error',
      })
      await fetchDocuments()
    }
  }

  const onDrop = e => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files?.[0]
    handleFile(file)
  }

  const onConfirmDelete = async () => {
    if (!docToDelete) return
    setIsDeleting(true)
    try {
      await api.delete(`/api/documents/${docToDelete.id}`)
      setDocuments(prev => prev.filter(d => d.id !== docToDelete.id))
      toast({
        title: 'Document deleted',
        description: `"${docToDelete.title || docToDelete.file_name}" was removed.`,
        variant: 'default',
      })
      setDocToDelete(null)
    } catch (err) {
      toast({
        title: 'Delete failed',
        description: err.message,
        variant: 'error',
      })
    } finally {
      setIsDeleting(false)
    }
  }

  const isBusy = uploadState.status === 'uploading' || uploadState.status === 'processing'

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-lg font-semibold text-text-primary">Documents</h1>
          <p className="text-sm text-text-secondary mt-0.5">
            Upload PDF, TXT, or Markdown files (max 10 MB) to power your RAG knowledge base.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          leftIcon={<FilePlus2 size={14} />}
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
        >
          Upload
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          className="hidden"
          onChange={e => {
            handleFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </div>

      {/* Drag-and-drop upload zone */}
      <div
        onDragOver={e => {
          e.preventDefault()
          if (!isBusy) setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        onClick={() => !isBusy && fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={e => {
          if ((e.key === 'Enter' || e.key === ' ') && !isBusy) {
            e.preventDefault()
            fileInputRef.current?.click()
          }
        }}
        aria-label="Upload document dropzone"
        className={cn(
          'rounded-xl border-2 border-dashed p-6 mb-6 text-center transition-all duration-150 cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
          isDragging
            ? 'border-accent bg-accent-subtle'
            : 'border-border bg-bg-muted/50 hover:border-border-strong hover:bg-bg-muted',
          isBusy && 'cursor-wait opacity-90'
        )}
      >
        {uploadState.status === 'uploading' || uploadState.status === 'processing' ? (
          <div className="max-w-sm mx-auto space-y-2.5">
            <div className="flex items-center justify-center gap-2 text-sm font-medium text-text-primary">
              <Loader2 size={16} className="animate-spin text-accent" />
              <span className="truncate">{uploadState.fileName}</span>
            </div>
            <div className="w-full h-1.5 bg-bg-subtle rounded-full overflow-hidden">
              <div
                className="h-full bg-accent transition-all duration-200 rounded-full"
                style={{ width: `${uploadState.progress}%` }}
              />
            </div>
            <p className="text-xs text-text-secondary">
              {uploadState.status === 'uploading'
                ? `Uploading… ${uploadState.progress}%`
                : 'Extracting, chunking & indexing with Gemini…'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center">
            <div className="w-10 h-10 rounded-lg bg-accent-subtle flex items-center justify-center mb-3">
              <Upload size={18} className="text-accent" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-text-primary">
              Drag &amp; drop a file here, or <span className="text-accent">browse</span>
            </p>
            <p className="text-xs text-text-tertiary mt-1">
              Supports PDF, TXT, MD · up to 10 MB
            </p>
          </div>
        )}

        {uploadState.status === 'failed' && uploadState.error && (
          <div
            role="alert"
            onClick={e => e.stopPropagation()}
            className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-danger/10 border border-danger/20 text-xs text-danger"
          >
            <AlertCircle size={14} className="shrink-0" />
            <span>{uploadState.error}</span>
          </div>
        )}
      </div>

      {/* Loading skeleton */}
      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map(i => (
            <Skeleton.Card key={i} rows={2} />
          ))}
        </div>
      )}

      {/* Empty state */}
      {!isLoading && documents.length === 0 && (
        <Card className="flex flex-col items-center py-14 text-center">
          <div className="w-12 h-12 rounded-xl bg-accent-subtle flex items-center justify-center mb-4">
            <FileText size={22} className="text-accent" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-text-primary mb-1">
            No documents yet
          </h3>
          <p className="text-xs text-text-secondary max-w-sm leading-relaxed">
            Upload documents and Knowly will answer from them with exact source citations.
          </p>
          <Button
            variant="primary"
            size="sm"
            className="mt-5"
            leftIcon={<FilePlus2 size={14} />}
            onClick={() => fileInputRef.current?.click()}
          >
            Upload your first document
          </Button>
        </Card>
      )}

      {/* Document grid */}
      {!isLoading && documents.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {documents.map(doc => (
            <Card
              key={doc.id}
              padding="md"
              className="flex items-start justify-between gap-3 card-interactive"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-accent-subtle flex items-center justify-center shrink-0 mt-0.5">
                  <FileText size={16} className="text-accent" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text-primary truncate">
                    {doc.title || doc.file_name}
                  </p>
                  <p className="text-xs text-text-tertiary truncate mt-0.5">
                    {doc.file_name}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <StatusBadge status={doc.status} />
                    <span className="text-2xs text-text-tertiary">
                      {doc.chunk_count ?? 0} {doc.chunk_count === 1 ? 'chunk' : 'chunks'}
                    </span>
                    <span className="text-2xs text-text-tertiary">·</span>
                    <span className="text-2xs text-text-tertiary">
                      {formatDate(doc.created_at)}
                    </span>
                  </div>
                  {doc.status === 'failed' && doc.error_message && (
                    <p className="mt-2 text-xs text-danger leading-relaxed">
                      {doc.error_message}
                    </p>
                  )}
                  {doc.status === 'ready' && doc.summary && (
                    <p className="mt-2 text-xs text-text-secondary leading-relaxed line-clamp-3">
                      {doc.summary}
                    </p>
                  )}
                  {doc.status === 'ready' && (
                    <div className="mt-2.5">
                      <Button
                        variant="secondary"
                        size="xs"
                        leftIcon={<Sparkles size={12} />}
                        onClick={() =>
                          navigate('/chat', {
                            state: {
                              prompt: `Summarize "${doc.title || doc.file_name}" using its key points and cite sources.`,
                            },
                          })
                        }
                      >
                        Summarize
                      </Button>
                    </div>
                  )}
                </div>
              </div>

              <Button
                variant="ghost"
                size="xs"
                iconOnly
                aria-label={`Delete ${doc.title || doc.file_name}`}
                onClick={() => setDocToDelete(doc)}
                className="text-text-tertiary hover:text-danger shrink-0"
              >
                <Trash2 size={14} />
              </Button>
            </Card>
          ))}
        </div>
      )}

      {/* Delete confirmation modal */}
      <Modal
        open={!!docToDelete}
        onClose={() => !isDeleting && setDocToDelete(null)}
        title="Delete document?"
        description={`This will permanently delete "${docToDelete?.title || docToDelete?.file_name}" and all of its indexed chunks.`}
        size="sm"
      >
        <Modal.Footer className="px-0 pb-0 pt-3 border-t-0">
          <Button
            variant="ghost"
            size="sm"
            disabled={isDeleting}
            onClick={() => setDocToDelete(null)}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={isDeleting}
            onClick={onConfirmDelete}
          >
            Delete
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
    </div>
  )
}
