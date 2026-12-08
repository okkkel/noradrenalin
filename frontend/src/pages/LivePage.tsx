import { useNavigate } from 'react-router-dom';
import { useTranslation } from '../core/i18n';
import { Icon } from '../core/ui/Icon';
import { routes } from '../constants/routes';

/**
 * Live streaming is not implemented yet. Instead of a bare "coming soon"
 * mock, this page explains the state and routes viewers to content that
 * actually exists.
 */
export function LivePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-page items-center justify-center bg-surface p-6">
      <section className="flex w-full max-w-md flex-col items-center gap-4 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Icon name="sensors" size={32} />
        </span>
        <h1 className="text-heading-md text-text-primary">{t('live.title')}</h1>
        <p className="text-body-sm text-text-secondary">{t('live.body')}</p>
        <div className="mt-2 flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
          <button
            className="h-10 rounded-xl bg-primary px-5 text-body-sm font-semibold text-white transition-opacity hover:opacity-90"
            onClick={() => navigate(routes.forYou)}
            type="button"
          >
            {t('live.cta_feed')}
          </button>
          <button
            className="h-10 rounded-xl border border-border-default px-5 text-body-sm font-semibold text-text-primary transition-colors hover:border-primary hover:text-primary"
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
