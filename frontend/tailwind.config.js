/** @type {import('tailwindcss').Config} */

// Shared layout metrics – referenced by several utilities so the raw values
// live in exactly one place.
const topbarHeight = '56px';
const sidebarWidth = '200px';
const pageMinHeight = `calc(100vh - ${topbarHeight})`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Core surface colors (dark theme)
        surface: '#121416',
        'surface-low': '#1a1c1e',
        'surface-high': '#282a2c',
        'surface-elevated': '#1e2126',
        'surface-hover': '#1e2126',
        'surface-active': '#333537',
        'surface-translucent': 'rgba(255, 255, 255, 0.04)',

        // Wave 2 aliases aligned with DESIGN(4).md (additive only)
        'canvas': '#0f1113',
        'surface-raised': '#17191d',
        'hairline': 'rgba(255, 255, 255, 0.07)',
        'hairline-strong': 'rgba(255, 255, 255, 0.14)',
        'sage': '#9cc08f',

        // Brand colors
        primary: '#9cc08f',           // Sage green - primary accent
        'primary-hover': '#8eb381',
        'primary-muted': 'rgba(156, 192, 143, 0.1)',
        'primary-muted-hover': 'rgba(156, 192, 143, 0.18)',
        'primary-selection': 'rgba(156, 192, 143, 0.3)',

        // Semantic text colors
        'text-primary': '#e9eaec',
        'text-secondary': '#9aa0a6',
        'text-muted': '#6b7076',
        'text-inverse': '#121416',

        // Border colors
        'border-subtle': 'rgba(255, 255, 255, 0.07)',
        'border-default': 'rgba(255, 255, 255, 0.1)',
        'border-strong': 'rgba(255, 255, 255, 0.2)',
        'border-focus': '#9cc08f',

        // Overlay / scrim
        'overlay-light': 'rgba(12, 14, 16, 0.72)',
        'overlay-medium': 'rgba(0, 0, 0, 0.5)',
        'overlay-heavy': 'rgba(0, 0, 0, 0.6)',
        'overlay-modal': 'rgba(0, 0, 0, 0.7)',
        'overlay-meta': 'rgba(0, 0, 0, 0.4)',
        'overlay-video': 'rgba(23, 25, 29, 0.9)',

        // Media backgrounds
        'video-bg': '#0c0e10',        // Video player backdrop
        'app-icon-bg': '#0f1113',     // Settings app-icon preview

        // Gradient stops
        'gradient-video-start': 'transparent',
        'gradient-video-end': 'rgba(0, 0, 0, 0.85)',

        // Scrollbar
        'scrollbar-thumb': 'rgba(255, 255, 255, 0.15)',
        'scrollbar-thumb-hover': 'rgba(255, 255, 255, 0.3)',

        // Status / feedback
        'success': '#9cc08f',
        'warning': '#FFD60A',
        'error': '#ffb4ab',
        'error-bg': 'rgba(255, 180, 171, 0.1)',

        // Legacy brand colors (for migration period)
        'brand-red': '#DC3214',
        'brand-yellow': '#FFD60A',
        'brand-dark': '#111111',
      },

      spacing: {
        // Additional spacing values used in the codebase
        '0.75': '3px',
        '4.5': '18px',
        '5.5': '22px',
        '6.5': '26px',
        '7.5': '30px',
        '8.5': '34px',
        '9.5': '38px',
        '13': '52px',
        '15': '60px',
        'sidebar': sidebarWidth,
        'topbar': topbarHeight,
      },

      borderRadius: {
        '4xl': '16px',
        '5xl': '20px',
        'pill': '9999px',
        'modal': '10px',
        'squircle-sm': '28px',
        'squircle-md': '56px',
        'squircle-lg': '112px',
      },

      fontSize: {
        'display-xl': ['clamp(48px, 8vw, 112px)', { lineHeight: '1.1', fontWeight: '400' }],
        'display-lg': ['clamp(28px, 4vw, 40px)', { lineHeight: '1.2', fontWeight: '400' }],
        'display-md': ['22px', { lineHeight: '28px', fontWeight: '400' }],
        'heading-lg': ['26px', { lineHeight: '1.3', fontWeight: '600' }],
        'heading-md': ['18px', { lineHeight: '1.4', fontWeight: '600' }],
        'heading-sm': ['16px', { lineHeight: '1.4', fontWeight: '500' }],
        'body-lg': ['15px', { lineHeight: '1.5', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '1.5', fontWeight: '400' }],
        'body-sm': ['13px', { lineHeight: '1.5', fontWeight: '400' }],
        'caption-lg': ['12px', { lineHeight: '1.4', fontWeight: '500' }],
        'caption-md': ['12px', { lineHeight: '1.4', fontWeight: '400' }],
        'caption-sm': ['11px', { lineHeight: '1.4', fontWeight: '400' }],
        'caption-xs': ['10px', { lineHeight: '1.4', fontWeight: '500' }],
        // Material Symbols icon sizes
        'icon-sm': '16px',
        'icon-md': '18px',
        'icon-lg': '24px',
        'icon-xl': '28px',
        'icon-2xl': '32px',
        'icon-3xl': '48px',
      },

      fontFamily: {
        sans: ['Inter', 'sans-serif'],
        serif: ['Source Serif 4', 'serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },

      fontWeight: {
        normal: '400',
        medium: '500',
        semibold: '600',
      },

      lineHeight: {
        tight: '1.1',
        snug: '1.35',
        relaxed: '1.6',
      },

      zIndex: {
        'dropdown': '50',
        'modal': '60',
        'toast': '70',
      },

      boxShadow: {
        'glass': '0 4px 24px rgba(0, 0, 0, 0.3)',
        'glass-lg': '0 8px 48px rgba(0, 0, 0, 0.4)',
        'inner-glow': 'inset 0 0 0 1px rgba(255, 255, 255, 0.05)',
        'focus-ring': '0 0 0 2px #9cc08f',
      },

      backdropBlur: {
        'xs': '2px',
        'sm': '4px',
        'md': '8px',
        'lg': '12px',
        'xl': '16px',
      },

      transitionDuration: {
        'fast': '150ms',
        'normal': '200ms',
        'slow': '300ms',
      },

      transitionTimingFunction: {
        'ease-out-expo': 'cubic-bezier(0.19, 1, 0.22, 1)',
      },

      aspectRatio: {
        'video': '9 / 16',
        'video-inverse': '16 / 9',
        'card': '3 / 4',
        'square': '1 / 1',
      },

      width: {
        'sidebar': sidebarWidth,
        'sidebar-collapsed': '56px',
        'comments-drawer': '300px',
        'device': '390px',
        'creator-panel': '270px',
      },

      height: {
        'topbar': topbarHeight,
        'topbar-mobile': '112px',
        'bottom-nav': '56px',
        'feed-tabs': topbarHeight,
        'status-bar': '20px',
        'device': '844px',
        'page': pageMinHeight,
      },

      minHeight: {
        '75': '300px',
        'device': '844px',
        'page': pageMinHeight,
      },

      maxWidth: {
        'page': '1180px',
        'video': '600px',
        'device': '390px',
        'screen-90': '90vw',
        'modal-sm': '380px',
        'modal-md': '480px',
        'modal-lg': '640px',
        'modal-xl': '800px',
      },

      minWidth: {
        'mobile': '320px',
        'tag-input': '120px',
      },

      maxHeight: {
        'menu': '300px',
      },

      opacity: {
        '5': '0.05',
        '15': '0.15',
        '85': '0.85',
      },

      scale: {
        '95': '0.95',
        '98': '0.98',
        '102': '1.02',
      },

      strokeWidth: {
        '2.5': '2.5',
        '3': '3',
      },

      borderWidth: {
        '3': '3px',
      },

      keyframes: {
        pulse: {
          '50%': { opacity: '0.25' },
        },
        spin: {
          to: { transform: 'rotate(360deg)' },
        },
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        slideUp: {
          from: { transform: 'translateY(10px)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
        slideDown: {
          from: { transform: 'translateY(-10px)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
        likePop: {
          '0%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(1.25)' },
          '100%': { transform: 'scale(1)' },
        },
        scaleIn: {
          from: { transform: 'scale(0.96)', opacity: '0' },
          to: { transform: 'scale(1)', opacity: '1' },
        },
      },

      animation: {
        pulse: 'pulse 1.5s ease-in-out infinite',
        spin: 'spin 1s linear infinite',
        'fade-in': 'fadeIn 150ms ease-out',
        'slide-up': 'slideUp 200ms ease-out',
        'slide-down': 'slideDown 200ms ease-out',
        'like-pop': 'likePop 300ms ease-out',
        'scale-in': 'scaleIn 150ms ease-out',
      },
    },
  },
  plugins: [],
};
