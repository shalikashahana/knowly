import { forwardRef } from 'react'
import { cn } from '@/lib/cn'

/**
 * Input – text field with optional label, hint, error, left/right addons.
 *
 * <Input label="Email" type="email" placeholder="you@example.com" />
 * <Input label="Search" leftAddon={<SearchIcon />} error="Required" />
 */
export const Input = forwardRef(function Input(
  {
    label,
    hint,
    error,
    leftAddon,
    rightAddon,
    className,
    id,
    ...props
  },
  ref
) {
  const inputId = id ?? (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined)

  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label
          htmlFor={inputId}
          className="text-sm font-medium text-text-primary select-none"
        >
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        {leftAddon && (
          <span className="absolute left-3 text-text-tertiary pointer-events-none flex items-center">
            {leftAddon}
          </span>
        )}
        <input
          ref={ref}
          id={inputId}
          className={cn(
            'w-full h-9 rounded-md border bg-bg text-text-primary text-sm',
            'placeholder:text-text-tertiary',
            'transition-all duration-150',
            'focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent',
            error
              ? 'border-danger focus:ring-danger'
              : 'border-border hover:border-border-strong',
            leftAddon  ? 'pl-9'  : 'pl-3',
            rightAddon ? 'pr-9'  : 'pr-3',
            'disabled:opacity-50 disabled:cursor-not-allowed',
            className
          )}
          aria-invalid={!!error}
          aria-describedby={
            error   ? `${inputId}-error` :
            hint    ? `${inputId}-hint`  : undefined
          }
          {...props}
        />
        {rightAddon && (
          <span className="absolute right-3 text-text-tertiary flex items-center">
            {rightAddon}
          </span>
        )}
      </div>
      {hint && !error && (
        <p id={`${inputId}-hint`} className="text-xs text-text-tertiary">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${inputId}-error`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  )
})
