import { Icon } from '../../ui/Icon';
import { useTranslation } from '../../i18n';

/**
 * First-run welcome screen. Shown once before the login screen; the caller
 * persists the dismissal so returning visitors go straight to sign-in.
 */
export function WelcomeScreen({ onContinue }: { onContinue: () => void }) {
  const { t } = useTranslation();

  const highlights = [
    { icon: 'play_circle', title: t('welcome.feature.watch.title'), body: t('welcome.feature.watch.body') },
    { icon: 'upload', title: t('welcome.feature.create.title'), body: t('welcome.feature.create.body') },
    { icon: 'chat_bubble', title: t('welcome.feature.connect.title'), body: t('welcome.feature.connect.body') },
  ];

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-surface p-6">
      {/* Soft brand glow, purely decorative. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 h-96 w-96 -translate-x-1/2 rounded-full bg-primary/20 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-48 right-0 h-96 w-96 rounded-full bg-primary/10 blur-3xl"
      />

      <section className="relative flex w-full max-w-lg flex-col items-center gap-6 text-center">
        <span className="font-serif text-display-lg font-medium text-primary">swipe</span>
        <h1 className="text-display-md text-text-primary">{t('welcome.title')}</h1>
        <p className="max-w-md text-body-md text-text-secondary">{t('welcome.subtitle')}</p>

        <ul className="flex w-full flex-col gap-3 text-left">
          {highlights.map((item) => (
            <li
              key={item.icon}
              className="flex items-start gap-3 rounded-2xl border border-border-subtle bg-surface-low p-4"
            >
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Icon name={item.icon} size={20} />
              </span>
              <div>
                <p className="text-body-sm font-semibold text-text-primary">{item.title}</p>
                <p className="text-caption-md text-text-secondary">{item.body}</p>
              </div>
            </li>
          ))}
        </ul>

        <button
          className="mt-2 h-11 w-full max-w-xs rounded-xl bg-primary px-6 text-body-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={onContinue}
          type="button"
        >
          {t('welcome.cta')}
        </button>
        <p className="text-caption-md text-text-secondary">{t('welcome.hint')}</p>
      </section>
    </main>
  );
}
