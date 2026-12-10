/** @type {import('tailwindcss').Config} */

// Shared layout metrics – referenced by several utilities so the raw values
// live in exactly one place.
const topbarHeight = '56px';
const sidebarWidth = '240px';
const pageMinHeight = `calc(100vh - ${topbarHeight})`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Stitch Noradrenalin dark botanical surface hierarchy
        surface: '#0F110F',
        'surface-container-low': '#161916',
        'surface-container': '#1D201C',
        'surface-container-high': '#262A25',
        'on-surface': '#ECEEE9',
        'on-surface-variant': '#9EA49B',
        outline: '#5D635B',
        'outline-variant': '#2D322C',

        // Legacy semantic surface aliases mapped to Stitch tokens
        'surface-low': '#161916',
        'surface-high': '#1D201C',
        'surface-elevated': '#262A25',
        'surface-hover': '#262A25',
        'surface-active': '#2D322C',
        'surface-translucent': 'rgba(255, 255, 255, 0.04)',
        canvas: '#0F110F',
        'surface-raised': '#1D201C',
        hairline: '#2D322C',
        'hairline-strong': '#5D635B',
        sage: '#A3C995',

        // Brand colors (Stitch sage green)
        primary: '#A3C995',
        'on-primary': '#11240C',
        'primary-container': '#24381E',
        'on-primary-container': '#D4FCC4',
        secondary: '#B8C7B2',
        'on-secondary': '#1B2618',
        'primary-hover': '#D4FCC4',
        'primary-muted': 'rgba(36, 56, 30, 0.72)',
        'primary-muted-hover': 'rgba(163, 201, 149, 0.22)',
        'primary-selection': 'rgba(163, 201, 149, 0.3)',

        // Semantic text colors
        'text-primary': '#ECEEE9',
        'text-secondary': '#9EA49B',
        'text-muted': '#5D635B',
        'text-inverse': '#11240C',

        // Border colors
        'border-subtle': '#2D322C',
        'border-default': '#2D322C',
        'border-strong': '#5D635B',
        'border-focus': '#A3C995',

        // Overlay / scrim
        'overlay-light': 'rgba(15, 17, 15, 0.78)',
        'overlay-medium': 'rgba(15, 17, 15, 0.65)',
        'overlay-heavy': 'rgba(15, 17, 15, 0.82)',
        'overlay-modal': 'rgba(15, 17, 15, 0.75)',
        'overlay-meta': 'rgba(15, 17, 15, 0.5)',
        'overlay-video': 'rgba(22, 25, 22, 0.9)',

        // Media backgrounds
        'video-bg': '#0F110F',
        'app-icon-bg': '#0F110F',

        // Gradient stops
        'gradient-video-start': 'transparent',
        'gradient-video-end': 'rgba(15, 17, 15, 0.92)',

        // Scrollbar
        'scrollbar-thumb': 'rgba(158, 164, 155, 0.2)',
        'scrollbar-thumb-hover': 'rgba(158, 164, 155, 0.38)',

        // Status / feedback
        success: '#A3C995',
        'on-success': '#11240C',
        warning: '#D4FCC4',
        error: '#F28B82',
        'on-error': '#3B0907',
        'error-bg': 'rgba(242, 139, 130, 0.12)',

        // Legacy brand colors (harmonized to Stitch palette)
        'brand-red': '#F28B82',
        'brand-yellow': '#A3C995',
        'brand-dark': '#11240C',
      },

      spacing: {
        '0.75': '3px',
        '4.5': '18px',
        '5.5': '22px',
        '6.5': '26px',
        '7.5': '30px',
        '8.5': '34px',
        '9.5': '38px',
        '13': '52px',
        '15': '60px',
        sidebar: sidebarWidth,
        topbar: topbarHeight,
        'bottom-nav': '56px',
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        section: '48px',
        'page-margin': '32px',
      },

      borderRadius: {
        sm: '6px',
        DEFAULT: '10px',
        md: '12px',
        lg: '16px',
        xl: '24px',
        '2xl': '16px',
        '4xl': '16px',
        '5xl': '20px',
        pill: '9999px',
        modal: '16px',
        'squircle-sm': '28px',
        'squircle-md': '56px',
        'squircle-lg': '112px',
      },

      fontSize: {
        // Stitch type scale
        'display-lg': ['44px', { lineHeight: '52px', letterSpacing: '-0.5px', fontWeight: '400' }],
        'display-lg-mobile': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-lg': ['32px', { lineHeight: '40px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-lg-mobile': ['24px', { lineHeight: '30px', letterSpacing: '0px', fontWeight: '400' }],
        'headline-md': ['24px', { lineHeight: '30px', letterSpacing: '0px', fontWeight: '400' }],
        'title-lg': ['20px', { lineHeight: '28px', letterSpacing: '0px', fontWeight: '600' }],
        'title-md': ['16px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '600' }],
        'label-lg': ['14px', { lineHeight: '20px', letterSpacing: '0.1px', fontWeight: '600' }],
        'label-md': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '500' }],
        'label-sm': ['11px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],

        // Existing type scale aliases
        'display-xl': ['clamp(48px, 8vw, 112px)', { lineHeight: '1.1', fontWeight: '400' }],
        'display-md': ['24px', { lineHeight: '30px', fontWeight: '400' }],
        'heading-lg': ['32px', { lineHeight: '40px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'heading-md': ['20px', { lineHeight: '28px', fontWeight: '600' }],
        'heading-sm': ['16px', { lineHeight: '24px', fontWeight: '600' }],
        'body-lg': ['16px', { lineHeight: '24px', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '20px', fontWeight: '400' }],
        'body-sm': ['14px', { lineHeight: '20px', fontWeight: '400' }],
        'caption-lg': ['12px', { lineHeight: '16px', fontWeight: '500' }],
        'caption-md': ['12px', { lineHeight: '16px', fontWeight: '500' }],
        'caption-sm': ['12px', { lineHeight: '16px', fontWeight: '400' }],
        'caption-xs': ['11px', { lineHeight: '16px', fontWeight: '500' }],

        // Material Symbols icon sizes
        'icon-sm': '16px',
        'icon-md': '18px',
        'icon-lg': '24px',
        'icon-xl': '28px',
        'icon-2xl': '32px',
        'icon-3xl': '48px',
      },

      fontFamily: {
        sans: ['"Instrument Sans"', 'sans-serif'],
        serif: ['"Alata"', 'sans-serif'],
        mono: ['"Spline Sans Mono"', 'monospace'],
        display: ['"Alata"', 'sans-serif'],
        headline: ['"Alata"', 'sans-serif'],
        title: ['"Instrument Sans"', 'sans-serif'],
        body: ['"Instrument Sans"', 'sans-serif'],
        label: ['"Instrument Sans"', 'sans-serif'],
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
        dropdown: '50',
        modal: '60',
        toast: '70',
      },

      boxShadow: {
        glass: '0 4px 24px rgba(0, 0, 0, 0.35)',
        'glass-lg': '0 12px 48px rgba(0, 0, 0, 0.5)',
        'inner-glow': 'inset 0 0 0 1px rgba(236, 238, 233, 0.05)',
        'focus-ring': '0 0 0 2px #A3C995',
      },

      backgroundImage: {
        // Soft sage light used behind the unauthenticated split screen.
        'login-ambient':
          'radial-gradient(52rem 32rem at 72% 8%, rgba(163, 201, 149, 0.07), transparent 65%), radial-gradient(38rem 26rem at 0% 100%, rgba(163, 201, 149, 0.05), transparent 70%)',
      },

      backdropBlur: {
        xs: '2px',
        sm: '4px',
        md: '8px',
        lg: '12px',
        xl: '16px',
      },

      transitionDuration: {
        fast: '120ms',
        normal: '200ms',
        slow: '300ms',
        'state-change': '120ms',
        'surface-enter': '260ms',
        'molecular-drift': '6000ms',
      },

      transitionTimingFunction: {
        'ease-out-expo': 'cubic-bezier(0.19, 1, 0.22, 1)',
        'state-change': 'ease-out',
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'molecular-drift': 'ease-in-out',
      },

      aspectRatio: {
        video: '9 / 14',
        'video-inverse': '16 / 9',
        card: '9 / 14',
        square: '1 / 1',
      },

      width: {
        sidebar: sidebarWidth,
        'sidebar-collapsed': '56px',
        'comments-drawer': '340px',
        device: '390px',
        'creator-panel': '270px',
      },

      height: {
        topbar: topbarHeight,
        'topbar-mobile': '112px',
        'bottom-nav': '56px',
        'feed-tabs': topbarHeight,
        'status-bar': '20px',
        device: '844px',
        page: pageMinHeight,
      },

      minHeight: {
        '75': '300px',
        device: '844px',
        page: pageMinHeight,
      },

      maxWidth: {
        page: '1080px',
        video: '600px',
        device: '390px',
        'screen-90': '90vw',
        'modal-sm': '380px',
        'modal-md': '480px',
        'modal-lg': '640px',
        'modal-xl': '800px',
      },

      minWidth: {
        mobile: '320px',
        'tag-input': '120px',
      },

      maxHeight: {
        menu: '300px',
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
        floatSlow: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-6px)' },
        },
        nodePulse: {
          '0%, 100%': { opacity: '0.45', transform: 'scale(1)' },
          '50%': { opacity: '1', transform: 'scale(1.18)' },
        },
        fadeSlideIn: {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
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
        'float-slow': 'floatSlow 6s ease-in-out infinite',
        'node-pulse': 'nodePulse 3.6s ease-in-out infinite',
        'node-pulse-delay': 'nodePulse 3.6s ease-in-out 1.2s infinite',
        enter: 'fadeSlideIn 260ms cubic-bezier(0.2, 0, 0, 1) forwards',
      },
    },
  },
  plugins: [],
};
