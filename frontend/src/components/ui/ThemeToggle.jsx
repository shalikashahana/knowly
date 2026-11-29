import { Moon, Sun } from 'lucide-react'
import { useTheme } from '@/hooks/useTheme'
import { Button } from './Button'

/**
 * ThemeToggle – accessible sun/moon button with tooltip.
 * Drop it anywhere; reads from ThemeProvider context.
 */
export function ThemeToggle({ size = 'sm', className }) {
  const { isDark, toggle } = useTheme()

  return (
    <Button
      variant="ghost"
      size={size}
      iconOnly
      onClick={toggle}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Light theme' : 'Dark theme'}
      className={className}
    >
      {isDark ? <Sun size={15} /> : <Moon size={15} />}
    </Button>
  )
}
