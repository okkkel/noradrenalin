import { useState } from 'react';
import { config } from '../../../config';
import { HexMark, MolecularDiagram } from '../../brand';
import { useTranslation } from '../../i18n';
import { Icon } from '../../ui';
import { AdminLoginForm } from './AdminLoginForm';
import { GoogleLoginButton } from './GoogleLoginButton';

/**
 * Unauthenticated entry matching the Stitch welcome/login split:
 * brand + molecule on the left, elevated auth card on the right.
 */
export function LoginScreen() {
  const { t } = useTranslation();
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const adminLoginEnabled = config.features.enableAdminLogin;
  const useAdminForm = adminLoginEnabled && showAdminLogin;

  return (
    <div className="flex min-h-screen flex-col justify-between bg-surface text-text-primary">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-8 pt-8">
        <div className="flex items-center gap-2">
          <HexMark />
          <span className="font-serif text-title-lg text-text-primary">Noradrenalin</span>
        </div>
        <span className="rounded-full border border-border-subtle bg-surface-low px-3 py-1 text-caption-md font-medium text-text-secondary">
          C8H11NO3
        </span>
      </header>

      <main className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-12 px-8 py-8 lg:grid-cols-12 lg:gap-16">
        <section className="flex animate-enter flex-col gap-6 lg:col-span-6">
          <div className="flex flex-col gap-4">
            <h1 className="text-balance font-serif text-display-md text-text-primary lg:text-display-lg">
              {t('auth.hero.title')}
            </h1>
            <p className="max-w-prose text-pretty text-body-lg text-text-secondary">
              {t('auth.hero.subtitle')}
            </p>
          </div>
          <MolecularDiagram />
        </section>

        <section className="flex animate-enter justify-center lg:col-span-6 lg:justify-end">
          <article className="flex w-full max-w-md flex-col gap-6 rounded-lg border border-border-subtle bg-surface-low p-8">
            <header className="flex flex-col gap-1">
              <h2 className="font-serif text-heading-md text-text-primary">
                {useAdminForm ? t('auth.card.admin_title') : t('auth.card.title')}
              </h2>
              <p className="text-body-md text-text-secondary">
                {useAdminForm ? t('auth.card.admin_subtitle') : t('auth.card.subtitle')}
              </p>
            </header>

            {useAdminForm ? (
              <AdminLoginForm />
            ) : (
              <div className="flex flex-col gap-4">
                <GoogleLoginButton />
                <div className="flex items-center gap-2 rounded-md border border-border-subtle bg-surface-raised px-3.5 py-2.5">
                  <Icon className="shrink-0 text-primary" name="verified_user" size={20} />
                  <span className="text-body-sm text-text-secondary">{t('auth.card.oauth_note')}</span>
                </div>
              </div>
            )}

            {adminLoginEnabled && (
              <footer className="flex items-center justify-between gap-2 border-t border-border-subtle pt-4">
                <span className="text-caption-md font-medium text-text-secondary">
                  {t('auth.card.operator')}
                </span>
                <button
                  aria-expanded={showAdminLogin}
                  className="inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-caption-md font-medium text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
                  onClick={() => setShowAdminLogin((value) => !value)}
                  type="button"
                >
                  <Icon name={showAdminLogin ? 'arrow_back' : 'admin_panel_settings'} size={18} />
                  {showAdminLogin ? t('auth.login.use_google') : t('auth.login.use_admin')}
                </button>
              </footer>
            )}
          </article>
        </section>
      </main>

      <footer className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-8 pb-6 text-caption-md font-medium text-text-secondary">
        <span>{t('auth.footer.brand')}</span>
        <span>{t('auth.footer.terms')}</span>
      </footer>
    </div>
  );
}
