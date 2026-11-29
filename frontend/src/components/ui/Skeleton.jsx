import { cn } from '@/lib/cn'

/**
 * Skeleton – animated placeholder for loading states.
 *
 * <Skeleton className="h-4 w-48" />
 * <Skeleton.Text lines={3} />
 * <Skeleton.Avatar size="md" />
 */

export function Skeleton({ className, ...props }) {
  return (
    <div
      aria-hidden="true"
      className={cn('skeleton', className)}
      {...props}
    />
  )
}

Skeleton.Text = function SkeletonText({ lines = 2, lastLineWidth = '60%', className }) {
  return (
    <div className={cn('flex flex-col gap-2', className)} aria-hidden="true">
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className="h-3.5 rounded"
          style={{ width: i === lines - 1 ? lastLineWidth : '100%' }}
        />
      ))}
    </div>
  )
}

Skeleton.Avatar = function SkeletonAvatar({ size = 'md' }) {
  const dim = {
    xs: 'w-6 h-6',
    sm: 'w-7 h-7',
    md: 'w-9 h-9',
    lg: 'w-11 h-11',
  }[size] ?? 'w-9 h-9'

  return <Skeleton className={cn('rounded-full', dim)} aria-hidden="true" />
}

Skeleton.Card = function SkeletonCard({ rows = 3 }) {
  return (
    <div className="bg-bg-muted border border-border rounded-lg p-4 space-y-3" aria-hidden="true">
      <div className="flex items-center gap-3">
        <Skeleton.Avatar />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-3.5 w-32 rounded" />
          <Skeleton className="h-3 w-20 rounded" />
        </div>
      </div>
      <Skeleton.Text lines={rows} />
    </div>
  )
}
