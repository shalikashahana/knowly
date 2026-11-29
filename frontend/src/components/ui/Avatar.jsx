import { cn } from '@/lib/cn'

/**
 * Avatar – displays a user's photo or initials fallback.
 *
 * <Avatar src={user.photo} name="Alice" size="md" />
 */

const sizes = {
  xs:  'w-6 h-6 text-2xs',
  sm:  'w-7 h-7 text-xs',
  md:  'w-9 h-9 text-sm',
  lg:  'w-11 h-11 text-base',
  xl:  'w-14 h-14 text-lg',
}

function getInitials(name = '') {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0].toUpperCase())
    .join('')
}

export function Avatar({ src, name, size = 'md', className, ...props }) {
  if (src) {
    return (
      <img
        src={src}
        alt={name ?? 'avatar'}
        className={cn(
          'rounded-full object-cover shrink-0 ring-2 ring-bg',
          sizes[size],
          className
        )}
        {...props}
      />
    )
  }

  return (
    <span
      aria-label={name ?? 'avatar'}
      className={cn(
        'inline-flex items-center justify-center rounded-full shrink-0',
        'bg-accent-muted text-accent font-semibold ring-2 ring-bg select-none',
        sizes[size],
        className
      )}
      {...props}
    >
      {getInitials(name)}
    </span>
  )
}
