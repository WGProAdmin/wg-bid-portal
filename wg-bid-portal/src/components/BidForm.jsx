import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Send, UserCheck } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { submitBid } from '../lib/boardApi.js';
import { digitsOnly } from '../lib/format.js';
import SignInForm from './SignInForm.jsx';
import { FieldError, Notice } from './States.jsx';

const EMPTY = { phone: null, amount: '', notes: '' }; // phone null = untouched, so the account's number shows

export default function BidForm({ listing }) {
  const { t, lang } = useI18n();
  const { session, userId, source, profile, profileError, retryProfile, endSession } = useAuth();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  // A different person signing in on the same device starts with a clean form. An expired session keeps what was typed.
  const lastUser = useRef(userId);
  useEffect(() => {
    if (!userId) return;
    if (lastUser.current && lastUser.current !== userId) { setForm(EMPTY); setErrors({}); setFormError(''); setDone(false); }
    lastUser.current = userId;
  }, [userId]);

  if (session === undefined) return <p className="muted" role="status">{t('common.loading')}</p>;
  if (!session) return <SignInForm idPrefix={`signin-${listing.listing_id}`} />;
  if (profileError) {
    return (
      <Notice>
        {t('signin.profileError')}{' '}
        <button type="button" className="btn btn-small" onClick={retryProfile}>{t('signin.retry')}</button>
      </Notice>
    );
  }
  if (!profile) return <p className="muted" role="status">{t('common.loading')}</p>;
  // Office staff who sign in with a property database login can open Admin but cannot bid.
  if (source === 'hub') return <Notice>{t('bid.staffCannotBid')}</Notice>;

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const phone = form.phone ?? profile.phone ?? '';

  const validate = () => {
    const next = {};
    if (phone.trim() !== '' && digitsOnly(phone).length < 10) next.phone = t('bid.errors.phone');
    const amount = Number(form.amount);
    if (!Number.isInteger(amount) || amount <= 0) next.amount = t('bid.errors.amount');
    return next;
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await submitBid({
        listing_id: listing.listing_id,
        // A listing for a potential property has no property ID yet; it carries the potential property's ID instead.
        property_id: listing.property_id || undefined,
        prospect_id: listing.property_id ? undefined : listing.prospect_id,
        cleaner_phone: phone.trim() || null,
        bid_amount: Number(form.amount),
        notes: form.notes.trim() || null,
        language: lang,
      });
      setDone(true);
      setForm(EMPTY);
    } catch (err) {
      if (err.code === 'session_expired' || err.code === 'sign_in_required') endSession('session_expired');
      else if (err.code === 'account_inactive') endSession('account_inactive');
      else {
        const known = ['listing_closed', 'duplicate_bid'];
        setFormError(t('bid.errors.' + (known.includes(err.code) ? err.code : 'generic')));
      }
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="success" role="status">
        <CheckCircle2 size={20} aria-hidden="true" />
        <div>
          <strong>{t('bid.successTitle')}</strong>
          <p>{t('bid.successBody')}</p>
          <button type="button" className="btn btn-small" style={{ marginTop: 10 }} onClick={() => setDone(false)}>{t('bid.another')}</button>
        </div>
      </div>
    );
  }

  const id = (name) => `bid-${listing.listing_id}-${name}`;

  return (
    <form onSubmit={onSubmit} noValidate aria-label={t('bid.title')}>
      <h4 style={{ marginBottom: 10 }}>{t('bid.title')}</h4>
      <div className="account">
        <UserCheck size={18} aria-hidden="true" />
        <div>
          <div>{t('bid.biddingAs', { name: profile.name })}</div>
          <div className="hint">{[profile.teammate_id, profile.email].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      <div className="field">
        <label htmlFor={id('phone')}>{t('bid.phone')}</label>
        <input id={id('phone')} type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => set('phone', e.target.value)} />
        <FieldError>{errors.phone}</FieldError>
      </div>
      <div className="field">
        <label htmlFor={id('amount')}>{t('bid.amount')}</label>
        <input id={id('amount')} type="number" inputMode="numeric" min="1" step="1" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
        <FieldError>{errors.amount}</FieldError>
      </div>
      <div className="field">
        <label htmlFor={id('notes')}>{t('bid.notes')}</label>
        <textarea id={id('notes')} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        <div className="hint">{t('bid.notesHint')}</div>
      </div>
      <FieldError>{formError}</FieldError>
      <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 6 }} disabled={busy}>
        <Send size={16} aria-hidden="true" />{busy ? t('bid.submitting') : t('bid.submit')}
      </button>
    </form>
  );
}
