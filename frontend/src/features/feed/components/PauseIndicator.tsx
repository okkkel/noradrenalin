interface PauseIndicatorProps {
  visible: boolean;
  onToggle: () => void;
}

/**
 * Centered play indicator, visible while paused.
 */
export function PauseIndicator({ visible, onToggle }: PauseIndicatorProps) {
  if (!visible) return null;

  return (
    <div
      onClick={onToggle}
      className="absolute inset-0 flex items-center justify-center z-20 cursor-pointer pointer-events-auto"
      data-purpose="center-pause-indicator"
    >
      <div className="w-16 h-16 bg-surface-elevated rounded-xl flex items-center justify-center shadow-glass-lg">
        <svg className="w-7 h-7 fill-text-primary translate-x-0.5" viewBox="0 0 24 24">
          <path d="M7 4.5V19.5L19.5 12L7 4.5Z" />
        </svg>
      </div>
    </div>
  );
}