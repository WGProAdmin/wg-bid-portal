import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardList, Search, Send } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { lookupProperties, myRequests, requestListing } from '../lib/boardApi.js';
import { digitsOnly, formatDate } from '../lib/format.js';
import SignInForm from './SignInForm.jsx';
import { FieldError, Notice } from './States.jsx';

const EMPTY = { phone: null, amount: '', notes: '' }; // phone null = untouched, so the account's number shows
const STATUS_CLASS = { pending: 'status', listed: 'status status-approved', declined: 'status status-denied' };
const KNOWN_ERRORS = ['already_listed', 'duplicate_request', 'too_many_requests', 'property_not_found'];

// Cleaners ask for a property that is in the database but not on the board. The team gets the request in the admin
// queue and can open the property for bids. This replaces the old monday.com form.
export default function RequestPanel() {
  const { t, lang } = useI18n();
  const { session, userId, source, profile, profileError, retryProfile, endSession } = useAuth();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [picked, setPicked] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [mine, setMine] = useState([]);

  // A different person signing in on the same device starts clean.
  const lastUser = useRef(userId);
  useEffect(() => {
    if (lastUser.current !== userId) {
      setQuery(''); setResults(null); setPicked(null); setForm(EMPTY); setErrors({}); setFormError(''); setDone(false); setMine([]);
    }
    lastUser.current = userId;
  }, [userId]);

  const sessionEnded = useCallback((err) => {
    if (err.code === 'session_expired' || err.code === 'sign_in_required') { endSession('session_expired'); return true; }
    if (err.code === 'account_inactive') { endSession('account_inactive'); return true; }
    return false;
  }, [endSession]);

  const loadMine = useCallback(async () => {
    try { setMine(await myRequests()); } catch (err) { if (!sessionEnded(err)) console.error('Request list load failed:', err); }
  }, [sessionEnded]);

  const ready = open && Boolean(profile) && source === 'portal';
  useEffect(() => { if (ready) loadMine(); }, [ready, loadMine]);

  const runSearch = async (e) => {
    e.preventDefault();
    setSearchError('');
    setDone(false);
    const q = query.trim();
    if (q.length < 3) { setResults(null); setSearchError(t('request.findHint')); return; }
    setSearching(true);
    try {
      setResults(await lookupProperties(q));
    } catch (err) {
      if (!sessionEnded(err)) setSearchError(t('request.errors.generic'));
    } finally {
      setSearching(false);
    }
  };

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const phone = form.phone ?? profile?.phone ?? '';

  const validate = () => {
    const next = {};
    const typed = phone.trim();
    if (typed !== '' && digitsOnly(typed).length < 10) next.phone = t('request.errors.phone');
    if (typed === '' && !profile?.email) next.phone = t('request.errors.phone');
    if (form.amount !== '') {
      const n = Number(form.amount);
      if (!Number.isInteger(n) || n <= 0) next.amount = t('request.errors.amount');
    }
    return next;
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length || !picked) return;
    setBusy(true);
    try {
      await requestListing({
        property_id: picked.id,
        amount: form.amount === '' ? null : Number(form.amount),
        notes: form.notes.trim() || null,
        cleaner_phone: phone.trim() || null,
        language: lang,
      });
      setDone(true);
      setPicked(null);
      setResults(null);
      setQuery('');
      setForm(EMPTY);
      loadMine();
    } catch (err) {
      if (!sessionEnded(err)) setFormError(t('request.errors.' + (KNOWN_ERRORS.includes(err.code) ? err.code : 'generic')));
    } finally {
      setBusy(false);
    }
  };

  const id = (name) => `request-${name}`;

  if (!open) {
    return (
      <div className="banner">
        <div>
          <div className="banner-title"><ClipboardList size={16} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />{t('request.title')}</div>
          <p>{t('request.body')}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>{t('request.open')}</button>
      </div>
    );
  }

  let body;
  if (session === undefined) body = <p className="muted" role="status">{t('common.loading')}</p>;
  else if (!session) body = <SignInForm idPrefix="request" />;
  else if (profileError) {
    body = (
      <Notice>
        {t('signin.profileError')}{' '}
        <button type="button" className="btn btn-small" onClick={retryProfile}>{t('signin.retry')}</button>
      </Notice>
    );
  } else if (!profile) body = <p className="muted" role="status">{t('common.loading')}</p>;
  else if (source === 'hub') body = <Notice>{t('request.staffNote')}</Notice>;
  else if (done) {
    body = (
      <div className="success" role="status">
        <CheckCircle2 size={20} aria-hidden="true" />
        <div>
          <strong>{t('request.successTitle')}</strong>
          <p>{t('request.successBody')}</p>
          <button type="button" className="btn btn-small" style={{ marginTop: 10 }} onClick={() => setDone(false)}>{t('request.another')}</button>
        </div>
      </div>
    );
  } else if (picked) {
    body = (
      <form onSubmit={onSubmit} noValidate aria-label={t('request.title')}>
        <p style={{ marginBottom: 12 }}>
          <span className="muted">{t('request.requesting')}: </span><strong>{picked.name}</strong>{' '}
          {picked.code && <span className="code" title={t('property.code')}>{picked.code}</span>}{' '}
          <button type="button" className="btn btn-small" onClick={() => setPicked(null)}>{t('request.change')}</button>
        </p>
        <div className="field">
          <label htmlFor={id('phone')}>{t('request.phone')}</label>
          <input id={id('phone')} type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => set('phone', e.target.value)} />
          <FieldError>{errors.phone}</FieldError>
        </div>
        <div className="field">
          <label htmlFor={id('amount')}>{t('request.amount')}</label>
          <input id={id('amount')} type="number" inputMode="numeric" min="1" step="1" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          <FieldError>{errors.amount}</FieldError>
        </div>
        <div className="field">
          <label htmlFor={id('notes')}>{t('request.notes')}</label>
          <textarea id={id('notes')} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          <div className="hint">{t('request.notesHint')}</div>
        </div>
        <FieldError>{formError}</FieldError>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Send size={16} aria-hidden="true" />{busy ? t('request.sending') : t('request.submit')}
        </button>
      </form>
    );
  } else {
    body = (
      <form onSubmit={runSearch} aria-label={t('request.title')}>
        <div className="field">
          <label htmlFor={id('find')}>{t('request.find')}</label>
          <input id={id('find')} type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          <div className="hint">{t('request.findHint')}</div>
        </div>
        <button className="btn btn-primary" type="submit" disabled={searching}>
          <Search size={16} aria-hidden="true" />{searching ? t('request.searching') : t('request.search')}
        </button>
        <FieldError>{searchError}</FieldError>
        {results && (results.length === 0
          ? <p className="muted" style={{ marginTop: 10 }}>{t('request.none')}</p>
          : (
            <ul className="result-list">
              {results.map((p) => (
                <li key={p.id}>
                  <span>
                    <strong>{p.name}</strong>{' '}
                    {p.code && <span className="code" title={t('property.code')}>{p.code}</span>}{' '}
                    <span className="muted">{[p.city, p.state].filter(Boolean).join(', ')}</span>
                  </span>
                  {p.on_board
                    ? <span className="muted">{t('request.onBoard')}</span>
                    : p.requested
                      ? <span className="muted">{t('request.requested')}</span>
                      : <button type="button" className="btn btn-small" onClick={() => { setPicked(p); setErrors({}); setFormError(''); }}>{t('request.select')}</button>}
                </li>
              ))}
            </ul>
          ))}
      </form>
    );
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h3>{t('request.title')}</h3>
        <button type="button" className="btn btn-small" onClick={() => setOpen(false)}>{t('common.close')}</button>
      </div>
      <p className="muted" style={{ marginBottom: 14 }}>{t('request.body')}</p>
      {body}
      {ready && mine.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <h4 style={{ marginBottom: 8 }}>{t('request.yours')}</h4>
          <ul className="result-list">
            {mine.map((r) => (
              <li key={r.id}>
                <span>
                  <strong>{r.property_name}</strong>{' '}
                  {r.property_code && <span className="code" title={t('property.code')}>{r.property_code}</span>}{' '}
                  <span className="muted">{formatDate(r.created_at, lang)}</span>
                  {r.status === 'declined' && r.decision_note && <div className="muted" style={{ fontSize: '0.85rem' }}>{r.decision_note}</div>}
                </span>
                <span className={STATUS_CLASS[r.status] || 'status'}>{t('request.status.' + r.status)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
