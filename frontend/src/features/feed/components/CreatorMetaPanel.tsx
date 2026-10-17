import { useTranslation } from '../../../core/i18n';
import type { Video } from '../../../core/types';

/** Props for the CreatorMetaPanel component. */
interface CreatorMetaPanelProps {
  /** Current video (for author info, description, title). */
  video: Video | null;
  /** Whether the current user is following the creator. */
  isFollowing: boolean;
  /** Callback when follow button is toggled. */
  onToggleFollow: () => void;
  /** Array of hashtag strings to display. */
  hashtags: string[];
}

/**
 * Bottom-left creator information, caption, hashtags, and sound row.
 */
export function CreatorMetaPanel({
  video,
  isFollowing,
  onToggleFollow,
  hashtags,
}: CreatorMetaPanelProps) {
  const { t } = useTranslation();
  return (
    <section
      className="w-creator-panel bg-overlay-meta rounded-xl p-3 flex flex-col gap-2.5 text-text-primary"
      data-purpose="creator-meta-panel"
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 overflow-hidden">
          <span className="font-bold text-body-sm tracking-tight truncate">
            @{video?.author.username ?? 'jonas_berlin'}
          </span>
          <span
            className="inline-flex items-center justify-center w-4 h-4 bg-warning rounded-full flex-shrink-0"
            title={t('feed.creator.verified')}
          >
            <svg className="w-2.5 h-2.5 stroke-brand-dark stroke-3 fill-none" viewBox="0 0 24 24">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </span>
        </div>
        <button
          onClick={onToggleFollow}
          className={`px-2.5 py-1 font-semibold text-caption-md rounded-md uppercase tracking-wider flex-shrink-0 transition-colors ${
            isFollowing ? 'bg-surface-high text-text-primary border border-border-default' : 'bg-text-inverse text-text-primary hover:bg-text-primary/80'
          }`}
          type="button"
        >
          {isFollowing ? t('feed.creator.following') : t('feed.creator.follow')}
        </button>
      </div>

      <p className="text-caption-md leading-relaxed text-text-primary/95 font-normal">
        {video?.description || video?.title || t('feed.creator.loading')}
      </p>

      <div className="flex flex-wrap gap-1.5" data-purpose="hashtag-chips">
        {hashtags.map((tag) => (
          <span
            key={tag}
            className="px-2 py-0.5 bg-warning text-brand-dark font-bold text-caption-xs rounded"
          >
            {tag}
          </span>
        ))}
      </div>

      <div className="flex items-center gap-2 text-text-primary/80 text-caption-xs pt-0.5">
        <svg className="w-3.5 h-3.5 fill-text-primary flex-shrink-0" viewBox="0 0 24 24">
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
        </svg>
        <span className="truncate text-caption-sm">
          {t('feed.creator.sound', { author: video?.author.displayName ?? 'Jonas' })}
        </span>
      </div>
    </section>
  );
}