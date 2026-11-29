/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      // ── Typography ─────────────────────────────────────────────────────────
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Menlo', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.625rem', { lineHeight: '0.875rem' }],
      },

      // ── Colour tokens (map to CSS variables) ───────────────────────────────
      colors: {
        // Surface
        bg:         'hsl(var(--color-bg)         / <alpha-value>)',
        'bg-muted': 'hsl(var(--color-bg-muted)   / <alpha-value>)',
        'bg-subtle':'hsl(var(--color-bg-subtle)  / <alpha-value>)',

        // Border
        border:     'hsl(var(--color-border)      / <alpha-value>)',
        'border-strong':'hsl(var(--color-border-strong) / <alpha-value>)',

        // Text
        'text-primary':  'hsl(var(--color-text-primary)  / <alpha-value>)',
        'text-secondary':'hsl(var(--color-text-secondary) / <alpha-value>)',
        'text-tertiary': 'hsl(var(--color-text-tertiary)  / <alpha-value>)',
        'text-disabled': 'hsl(var(--color-text-disabled)  / <alpha-value>)',
        'text-inverse':  'hsl(var(--color-text-inverse)   / <alpha-value>)',

        // Accent – Indigo #5B5BD6
        accent: {
          DEFAULT: 'hsl(var(--color-accent)         / <alpha-value>)',
          hover:   'hsl(var(--color-accent-hover)   / <alpha-value>)',
          subtle:  'hsl(var(--color-accent-subtle)  / <alpha-value>)',
          muted:   'hsl(var(--color-accent-muted)   / <alpha-value>)',
        },

        // Semantic
        success: 'hsl(var(--color-success) / <alpha-value>)',
        warning: 'hsl(var(--color-warning) / <alpha-value>)',
        danger:  'hsl(var(--color-danger)  / <alpha-value>)',
        info:    'hsl(var(--color-info)    / <alpha-value>)',
      },

      // ── 8-px spacing scale ─────────────────────────────────────────────────
      spacing: {
        4.5: '1.125rem',
        13:  '3.25rem',
        15:  '3.75rem',
        18:  '4.5rem',
        22:  '5.5rem',
        68:  '17rem',
        72:  '18rem',
        76:  '19rem',
        80:  '20rem',
      },

      // ── Radius ─────────────────────────────────────────────────────────────
      borderRadius: {
        xs: '4px',
        sm: '6px',
        DEFAULT: '8px',
        md: '10px',
        lg: '12px',
        xl: '16px',
        '2xl': '20px',
      },

      // ── Shadows ────────────────────────────────────────────────────────────
      boxShadow: {
        xs: '0 1px 2px 0 rgb(0 0 0 / 0.04)',
        sm: '0 1px 3px 0 rgb(0 0 0 / 0.06), 0 1px 2px -1px rgb(0 0 0 / 0.04)',
        DEFAULT:
          '0 2px 8px -1px rgb(0 0 0 / 0.08), 0 1px 3px -1px rgb(0 0 0 / 0.04)',
        md: '0 4px 16px -2px rgb(0 0 0 / 0.10), 0 2px 6px -2px rgb(0 0 0 / 0.05)',
        lg: '0 8px 32px -4px rgb(0 0 0 / 0.12), 0 4px 10px -4px rgb(0 0 0 / 0.06)',
        xl: '0 16px 48px -8px rgb(0 0 0 / 0.14), 0 8px 16px -8px rgb(0 0 0 / 0.08)',
        inner: 'inset 0 1px 3px 0 rgb(0 0 0 / 0.06)',
        'accent-glow': '0 0 0 3px hsl(var(--color-accent) / 0.18)',
      },

      // ── Transitions ────────────────────────────────────────────────────────
      transitionDuration: {
        DEFAULT: '150ms',
        200: '200ms',
      },
      transitionTimingFunction: {
        DEFAULT: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },

      // ── Keyframes / animations ─────────────────────────────────────────────
      keyframes: {
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to:   { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-in-left': {
          from: { opacity: '0', transform: 'translateX(-16px)' },
          to:   { opacity: '1', transform: 'translateX(0)' },
        },
        'slide-in-right': {
          from: { opacity: '0', transform: 'translateX(16px)' },
          to:   { opacity: '1', transform: 'translateX(0)' },
        },
        'zoom-in': {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to:   { opacity: '1', transform: 'scale(1)' },
        },
        shimmer: {
          '0%':   { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition:  '200% 0' },
        },
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(8px) scale(0.98)' },
          to:   { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
      },
      animation: {
        'fade-in':       'fade-in 200ms cubic-bezier(0.16,1,0.3,1) both',
        'slide-in-left': 'slide-in-left 200ms cubic-bezier(0.16,1,0.3,1) both',
        'slide-in-right':'slide-in-right 200ms cubic-bezier(0.16,1,0.3,1) both',
        'zoom-in':       'zoom-in 150ms cubic-bezier(0.16,1,0.3,1) both',
        'shimmer':       'shimmer 1.6s linear infinite',
        'toast-in':      'toast-in 200ms cubic-bezier(0.16,1,0.3,1) both',
      },
    },
  },
  plugins: [],
}
