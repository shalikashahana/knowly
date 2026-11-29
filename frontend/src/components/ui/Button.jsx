import { forwardRef } from 'react'
import { cn } from '@/lib/cn'

/**
 * Button – supports 4 variants × 3 sizes, loading + icon states.
 *
 * <Button variant="primary" size="md" loading>Save</Button>
 * <Button variant="ghost" size="sm" leftIcon={<PlusIcon />}>Add</Button>
 */

const variants = {
  primary:
    'bg-accent text-text-inverse hover:bg-accent-hover shadow-xs ' +
    'active:scale-[0.98] disabled:opacity-50',
  secondary:
    'bg-bg-muted text-text-primary border border-border hover:bg-bg-subtle ' +
    'hover:border-border-strong active:scale-[0.98] disabled:opacity-50',
  ghost:
    'text-text-secondary hover:bg-bg-subtle hover:text-text-primary ' +
    'active:scale-[0.98] disabled:opacity-50',
  danger:
    'bg-danger text-white hover:opacity-90 shadow-xs ' +
    'active:scale-[0.98] disabled:opacity-50',
}

const sizes = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-sm',
  sm: 'h-8 px-3 text-xs gap-1.5 rounded',
  md: 'h-9 px-4 text-sm gap-2 rounded-md',
  lg: 'h-11 px-5 text-base gap-2.5 rounded-lg',
}

export const Button = forwardRef(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    leftIcon,
    rightIcon,
    iconOnly = false,
    className,
    disabled,
    children,
    ...props
  },
  ref
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        // Base
        'inline-flex items-center justify-center font-medium',
        'transition-all duration-150 cursor-pointer select-none',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
        'focus-visible:ring-offset-bg outline-none',
        // Variant + size
        variants[variant],
        sizes[size],
        // Icon-only: square button
        iconOnly && 'px-0 aspect-square',
        className
      )}
      {...props}
    >
      {loading ? (
        <Spinner size={size} />
      ) : (
        <>
          {leftIcon && <span className="shrink-0">{leftIcon}</span>}
          {children && <span>{children}</span>}
          {rightIcon && <span className="shrink-0">{rightIcon}</span>}
        </>
      )}
    </button>
  )
})

function Spinner({ size }) {
  const dim = size === 'xs' || size === 'sm' ? 'w-3 h-3' : 'w-4 h-4'
  return (
    <svg
      className={cn(dim, 'animate-spin')}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12" cy="12" r="10"
        stroke="currentColor" strokeWidth="3"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  )
}
