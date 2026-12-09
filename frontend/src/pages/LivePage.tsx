import { useNavigate } from 'react-router-dom';
import { useTranslation } from '../core/i18n';
import { Icon } from '../core/ui/Icon';
import { routes } from '../constants/routes';

/**
 * Live streaming is not implemented yet. Stitch empty-state card with
 * CTAs into the feed and discover.
 */
export function LivePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-page items-center justify-center bg-surface px-8 py-8">
      <section className="flex w-full max-w-md flex-col items-center gap-4 rounded-lg border border-border-subtle bg-surface-low p-8 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full border border-primary/30 bg-primary-container text-primary">
          <Icon name="sensors" size={28} />
        </span>
        <div className="flex flex-col gap-1">
          <h1 className="font-serif text-heading-md text-text-primary">{t('live.title')}</h1>
          <p className="text-pretty text-body-md text-text-secondary">{t('live.body')}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            className="rounded-md bg-primary px-5 py-2.5 text-label-lg font-semibold text-on-primary transition-colors hover:bg-on-primary-container"
            onClick={() => navigate(routes.forYou)}
            type="button"
          >
            {t('live.cta_feed')}
          </button>
          <button
            className="rounded-md border border-border-subtle bg-surface-raised px-5 py-2.5 text-label-lg font-semibold text-text-primary transition-colors hover:border-border-default hover:bg-surface-hover"
            onClick={() => navigate(routes.discover)}
            type="button"
          >
            {t('live.cta_discover')}
          </button>
        </div>
      </section>
    </div>
  );
}
