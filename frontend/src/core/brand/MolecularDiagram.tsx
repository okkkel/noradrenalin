import { useTranslation } from '../i18n';

interface MolecularDiagramProps {
  className?: string;
}

/**
 * Animated C8H11NO3 structure card from the Stitch welcome/login mock.
 */
export function MolecularDiagram({ className = '' }: MolecularDiagramProps) {
  const { t } = useTranslation();

  return (
    <div
      className={`relative flex w-full max-w-md flex-col gap-4 rounded-lg border border-border-subtle bg-surface-low p-6 ${className}`}
    >
      <div className="flex items-center justify-between">
        <span className="text-caption-md font-medium text-text-secondary">
          {t('auth.molecule.label')}
        </span>
        <span className="text-caption-md font-medium text-primary">
          {t('auth.molecule.status')}
        </span>
      </div>

      <div className="flex items-center justify-center py-2 animate-float-slow">
        <svg
          aria-label={t('auth.molecule.a11y')}
          className="h-36 w-full max-w-[320px]"
          fill="none"
          role="img"
          viewBox="0 0 320 140"
        >
          <polygon
            points="88,40 120,58 120,94 88,112 56,94 56,58"
            stroke="#5D635B"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
          <polygon
            points="88,49 112,63 112,89 88,103 64,89 64,63"
            stroke="#2D322C"
            strokeDasharray="4 3"
            strokeWidth="1.25"
          />
          <line x1="56" x2="32" y1="58" y2="44" stroke="#5D635B" strokeWidth="1.5" />
          <line x1="56" x2="32" y1="94" y2="108" stroke="#5D635B" strokeWidth="1.5" />
          <polyline
            points="120,58 156,40 192,60 228,40 262,58"
            stroke="#A3C995"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.75"
          />
          <line x1="156" x2="156" y1="40" y2="16" stroke="#5D635B" strokeWidth="1.5" />

          <circle cx="32" cy="44" fill="#1D201C" r="4" stroke="#9EA49B" strokeWidth="1.5" />
          <circle cx="32" cy="108" fill="#1D201C" r="4" stroke="#9EA49B" strokeWidth="1.5" />
          <circle cx="156" cy="16" fill="#1D201C" r="4" stroke="#9EA49B" strokeWidth="1.5" />

          <circle className="animate-node-pulse" cx="120" cy="58" fill="#A3C995" r="4.5" />
          <circle className="animate-node-pulse-delay" cx="192" cy="60" fill="#A3C995" r="4.5" />
          <circle className="animate-node-pulse" cx="262" cy="58" fill="#A3C995" r="5.5" />

          <text fill="#9EA49B" fontFamily="Spline Sans Mono, monospace" fontSize="11" x="12" y="42">
            HO
          </text>
          <text fill="#9EA49B" fontFamily="Spline Sans Mono, monospace" fontSize="11" x="12" y="116">
            HO
          </text>
          <text fill="#9EA49B" fontFamily="Spline Sans Mono, monospace" fontSize="11" x="164" y="19">
            OH
          </text>
          <text fill="#A3C995" fontFamily="Spline Sans Mono, monospace" fontSize="11" x="272" y="62">
            NH2
          </text>
        </svg>
      </div>

      <div className="flex items-center justify-between border-t border-border-subtle pt-3">
        <span className="text-body-sm text-text-secondary">{t('auth.molecule.nav_hint')}</span>
        <span className="text-caption-md font-medium text-text-primary">v1.0</span>
      </div>
    </div>
  );
}
