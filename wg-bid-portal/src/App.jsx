import { useCallback, useEffect, useState } from 'react';
import TopBar from './components/TopBar.jsx';
import SignInDialog from './components/SignInDialog.jsx';
import SignInForm from './components/SignInForm.jsx';
import { Loading, Notice } from './components/States.jsx';
import BoardPage from './pages/BoardPage.jsx';
import AdminPage from './pages/AdminPage.jsx';
import { useAuth } from './auth/AuthContext.jsx';
import { useI18n } from './i18n/index.jsx';
import { portalConfigured } from './lib/config.js';

// Only a plain #name hash is used for routing, so links stay bookmarkable.
const readView = () => (window.location.hash === '#admin' ? 'admin' : 'board');

export default function App() {
  const { t, lang } = useI18n();
  const { session, profile, profileError, retryProfile, isAdmin } = useAuth();
  const [view, setView] = useState(readView);
  const [signInOpen, setSignInOpen] = useState(false);
  const closeSignIn = useCallback(() => setSignInOpen(false), []);

  useEffect(() => {
    const onHash = () => setView(readView());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => { document.documentElement.lang = lang; }, [lang]);

  const go = useCallback((next) => { window.location.hash = next === 'admin' ? 'admin' : ''; setView(next); }, []);

  // Admin is only for admin and director accounts. Anyone else who lands on #admin (an old bookmark, a shared link)
  // goes back to the property list once their account has loaded.
  const knownNotAdmin = Boolean(session && profile && !isAdmin);
  useEffect(() => { if (view === 'admin' && knownNotAdmin) go('board'); }, [view, knownNotAdmin, go]);

  const openSignIn = () => { go('board'); setSignInOpen(true); };

  let page;
  if (view !== 'admin' || knownNotAdmin) page = <BoardPage />;
  else if (!portalConfigured) page = <Notice>{t('admin.notConfigured')}</Notice>;
  else if (session === undefined) page = <Loading label={t('common.loading')} />;
  else if (session === null) {
    page = (
      <div className="login">
        <div className="panel"><SignInForm idPrefix="admin" titleKey="admin.signInTitle" bodyKey="signin.adminBody" /></div>
      </div>
    );
  } else if (profileError) {
    page = (
      <div className="login">
        <div className="panel">
          <Notice>{t('signin.profileError')}</Notice>
          <button type="button" className="btn btn-small" onClick={retryProfile}>{t('signin.retry')}</button>
        </div>
      </div>
    );
  } else if (!profile) page = <Loading label={t('common.loading')} />;
  else page = <AdminPage />;

  return (
    <>
      <TopBar view={view} onNavigate={go} onSignIn={openSignIn} />
      <SignInDialog open={signInOpen} onClose={closeSignIn} />
      <main className="page">{page}</main>
    </>
  );
}
