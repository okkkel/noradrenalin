import { useTranslation } from '../core/i18n';

export function MockPage({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-page items-center justify-center bg-surface p-6">
      <div className="text-center">
        <h1 className="text-display-lg text-text-primary font-normal mb-4">{title}</h1>
        <p className="text-body-md text-text-secondary">{t('mock.coming_soon')}</p>
      </div>
    </div>
  );
}
