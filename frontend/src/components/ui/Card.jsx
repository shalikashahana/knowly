import { cn } from '@/lib/cn'

/**
 * Card – a surface container with optional padding presets.
 *
 * <Card>…</Card>
 * <Card padding="lg" className="border-accent">…</Card>
 */

const paddings = {
  none: '',
  sm:   'p-3',
  md:   'p-4',
  lg:   'p-6',
}

export function Card({ padding = 'md', className, children, ...props }) {
  return (
    <div
      className={cn(
        'bg-bg-muted border border-border rounded-lg shadow-xs',
        'transition-shadow duration-150',
        paddings[padding],
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

Card.Header = function CardHeader({ className, children, ...props }) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 pb-3 mb-3',
        'border-b border-border',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

Card.Footer = function CardFooter({ className, children, ...props }) {
  return (
    <div
      className={cn(
        'flex items-center justify-end gap-2 pt-3 mt-3',
        'border-t border-border',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}
