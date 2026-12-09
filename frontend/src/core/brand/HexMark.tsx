interface HexMarkProps {
  className?: string;
}

/**
 * Minimalist norepinephrine hex mark used in the login header and sidebar brand.
 */
export function HexMark({ className = 'h-7 w-7 text-primary' }: HexMarkProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 32 32"
    >
      <polygon
        points="16,4 26,10 26,22 16,28 6,22 6,10"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.75"
      />
      <circle cx="16" cy="4" fill="currentColor" r="2.2" />
      <circle cx="26" cy="22" fill="currentColor" r="2.2" />
      <circle cx="6" cy="22" fill="currentColor" r="2.2" />
    </svg>
  );
}
