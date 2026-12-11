import { useState } from 'react';
import { ExternalLink, LogIn } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { config } from '../lib/config.js';
import { FieldError, Notice } from './States.jsx';

// One form for everyone. The heading and intro change with where it appears; the sign-in itself is always the same.
export default function SignInForm({ idPrefix, titleKey = 'signin.title', bodyKey = 'signin.body' }) {
  const { t } = useI18n();
  const { signIn, endedCode } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!identifier.trim() || !password) { setError('missing'); return; }
    setBusy(true);
    setError('');
    try {
      await signIn(identifier.trim(), password);
    } catch (err) {
      setError(err.code || 'generic');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} noValidate aria-label={t(titleKey)}>
      <h4>{t(titleKey)}</h4>
      <p className="hint" style={{ marginBottom: 10 }}>{t(bodyKey)}</p>
      {endedCode && <Notice>{t('signin.errors.' + endedCode)}</Notice>}
      <div className="field">
        <label htmlFor={`${idPrefix}-id`}>{t('signin.identifier')}</label>
        <input id={`${idPrefix}-id`} type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck="false" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-pw`}>{t('signin.password')}</label>
        <input id={`${idPrefix}-pw`} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <FieldError>{error && t('signin.errors.' + error)}</FieldError>
      <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 6 }} disabled={busy}>
        <LogIn size={16} aria-hidden="true" />{busy ? t('signin.busy') : t('signin.submit')}
      </button>
      <p className="hint" style={{ marginTop: 10 }}>
        {t('signin.help')}{' '}
        <a href={config.cleanerPortalUrl} target="_blank" rel="noopener noreferrer">{t('signin.helpLink')}<ExternalLink size={12} aria-hidden="true" style={{ marginLeft: 4, verticalAlign: '-1px' }} /></a>
      </p>
      <p className="hint">{t('signin.noLogin')}</p>
    </form>
  );
}
