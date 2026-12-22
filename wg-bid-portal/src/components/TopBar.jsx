import { LogIn, LogOut } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { useAuth } from '../auth/AuthContext.jsx';

export default function TopBar({ view, onNavigate, onSignIn }) {
  const { t, lang, setLang } = useI18n();
  const { session, profile, isAdmin, signOut } = useAuth();
  const waiting = profile && profile.pending_requests > 0 ? profile.pending_requests : 0; // cleaner requests waiting for the team
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">W&amp;G</div>
          <div>
            <div className="brand-title">{t('appTitle')}</div>
            <div className="brand-sub">{t('company')}</div>
          </div>
        </div>
        <nav className="topbar-actions" aria-label="Main">
          <button className="nav-btn" aria-current={view === 'board' ? 'page' : undefined} onClick={() => onNavigate('board')}>{t('nav.properties')}</button>
          {isAdmin && (
            <button className="nav-btn" aria-current={view === 'admin' ? 'page' : undefined} onClick={() => onNavigate('admin')}>
              {t('nav.admin')}
              {waiting > 0 && <span className="nav-badge" aria-label={t('nav.requestsWaiting', { n: waiting })}>{waiting}</span>}
            </button>
          )}
          {session === null && (
            <button className="nav-btn" onClick={onSignIn}>
              <LogIn size={16} aria-hidden="true" />{t('nav.signIn')}
            </button>
          )}
          {session && profile && profile.name && <span className="nav-user">{t('nav.signedInAs', { name: profile.name })}</span>}
          {session && (
            <button className="nav-btn" onClick={() => signOut().then(() => onNavigate('board'))}>
              <LogOut size={16} aria-hidden="true" />{t('nav.signOut')}
            </button>
          )}
          <div className="lang-toggle" role="group" aria-label={t('lang.label')}>
            <button aria-pressed={lang === 'en'} onClick={() => setLang('en')}>{t('lang.en')}</button>
            <button aria-pressed={lang === 'es'} onClick={() => setLang('es')}>{t('lang.es')}</button>
          </div>
        </nav>
      </div>
    </header>
  );
}
