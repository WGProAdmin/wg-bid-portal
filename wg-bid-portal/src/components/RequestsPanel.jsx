import { useMemo, useState } from 'react';
import { Check, MapPin, X } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { declineRequest, listFromRequest } from '../lib/adminApi.js';
import { formatDate, money } from '../lib/format.js';
import { Empty, FieldError, Loading, Notice } from './States.jsx';

const STATUS_CLASS = { pending: 'status', listed: 'status status-approved', declined: 'status status-denied' };

// The queue of cleaner requests for properties that are in the database but not on the board.
export default function RequestsPanel({ requests, loading, loadError, onChanged, onAuthError, canSeeContacts }) {
  const { t, lang } = useI18n();
  const [filter, setFilter] = useState('pending');
  const [active, setActive] = useState(null); // { id, mode: 'list' | 'decline' }
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [notes, setNotes] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState(null); // { id, msg }: shown under the request it belongs to
  const [busyId, setBusyId] = useState(null);

  const visible = useMemo(() => requests.filter((r) => filter === 'all' || r.status === 'pending'), [requests, filter]);

  const open = (id, mode) => { setActive({ id, mode }); setMin(''); setMax(''); setNotes(''); setNote(''); setError(null); };
  const close = () => { setActive(null); setError(null); };

  const failed = (id, err) => {
    if (err.code === 'not_admin' || err.code === 'session_expired') { onAuthError(err.code); return; }
    setError({ id, msg: t(err.code === 'forbidden' ? 'admin.forbidden' : 'admin.actionError') });
    // A request that someone else just handled is out of date; show the current queue.
    if (err.code === 'request_failed') onChanged();
  };

  const wholeOrBlank = (v) => (v === '' ? null : Number(v));
  const list = async (request) => {
    setError(null);
    const lo = wholeOrBlank(min);
    const hi = wholeOrBlank(max);
    const bad = [lo, hi].some((n) => n !== null && (!Number.isInteger(n) || n <= 0)) || (lo !== null && hi !== null && lo > hi);
    if (bad) { setError({ id: request.id, msg: t('bid.errors.amount') }); return; }
    setBusyId(request.id);
    try {
      await listFromRequest({ request_id: request.id, target_payout_min: lo, target_payout_max: hi, notes_for_cleaners: notes.trim() || null });
      close();
      await onChanged();
    } catch (err) { failed(request.id, err); } finally { setBusyId(null); }
  };

  const decline = async (request) => {
    setError(null);
    setBusyId(request.id);
    try {
      await declineRequest(request.id, note.trim() || null);
      close();
      await onChanged();
    } catch (err) { failed(request.id, err); } finally { setBusyId(null); }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h3>{t('requests.title')}</h3>
          <p className="sub">{t('requests.body')}</p>
        </div>
        <div className="field" style={{ margin: 0, minWidth: 200 }}>
          <label htmlFor="request-filter">{t('requests.show')}</label>
          <select id="request-filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="pending">{t('requests.pendingOnly')}</option>
            <option value="all">{t('requests.all')}</option>
          </select>
        </div>
      </div>

      {loadError && <Notice>{t('requests.loadError')}</Notice>}
      {loading && requests.length === 0 && <Loading label={t('common.loading')} />}
      {!loading && !loadError && visible.length === 0 && <Empty title={t('requests.emptyTitle')} body={t('requests.emptyBody')} />}

      {visible.map((r) => {
        const isActive = active && active.id === r.id;
        const place = [r.market].filter(Boolean).join(', ');
        return (
          <section className="listing" key={r.id}>
            <div className="listing-head">
              <div>
                <div className="title-row">
                  <h3>{r.property_name}</h3>
                  {r.property_code && <span className="code" title={t('property.code')}>{r.property_code}</span>}
                </div>
                <div className="meta">
                  {place && <><MapPin size={13} aria-hidden="true" style={{ verticalAlign: '-2px' }} /> {place} · </>}
                  {t('requests.from', { name: r.cleaner_name })} · {formatDate(r.created_at, lang)}
                </div>
              </div>
              <span className={STATUS_CLASS[r.status] || 'status'}>{t('requests.status.' + r.status)}</span>
            </div>

            <div style={{ padding: 16, display: 'grid', gap: 8 }}>
              {canSeeContacts && (r.cleaner_phone || r.cleaner_email) && (
                <div>{[r.cleaner_phone, r.cleaner_email].filter(Boolean).join(' · ')}</div>
              )}
              {r.requested_amount != null && <div>{t('requests.wants', { amount: money(r.requested_amount) })}</div>}
              {r.notes && <div className="notes-block">{r.notes}</div>}
              {r.status !== 'pending' && (
                <div className="muted" style={{ fontSize: '0.88rem' }}>
                  {t('requests.handled', { by: r.decided_by_name || '', date: formatDate(r.decided_at, lang) })}
                  {r.decision_note && <> · {t('requests.note', { note: r.decision_note })}</>}
                </div>
              )}

              {r.status === 'pending' && !isActive && (
                <div className="btn-row">
                  {r.open_listing_id ? (
                    <>
                      <span className="muted" style={{ alignSelf: 'center' }}>{t('requests.openNow')}</span>
                      <button type="button" className="btn btn-primary btn-small" disabled={busyId === r.id} onClick={() => list(r)}>
                        <Check size={14} aria-hidden="true" />{t('requests.markListed')}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-primary btn-small" onClick={() => open(r.id, 'list')}>
                      <Check size={14} aria-hidden="true" />{t('requests.listIt')}
                    </button>
                  )}
                  <button type="button" className="btn btn-small" onClick={() => open(r.id, 'decline')}>
                    <X size={14} aria-hidden="true" />{t('requests.decline')}
                  </button>
                </div>
              )}

              {isActive && active.mode === 'list' && (
                <form onSubmit={(e) => { e.preventDefault(); list(r); }}>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor={`req-min-${r.id}`}>{t('admin.payoutMin')}</label>
                      <input id={`req-min-${r.id}`} type="number" inputMode="numeric" min="1" step="1" value={min} onChange={(e) => setMin(e.target.value)} />
                    </div>
                    <div className="field">
                      <label htmlFor={`req-max-${r.id}`}>{t('admin.payoutMax')}</label>
                      <input id={`req-max-${r.id}`} type="number" inputMode="numeric" min="1" step="1" value={max} onChange={(e) => setMax(e.target.value)} />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor={`req-notes-${r.id}`}>{t('admin.cleanerNotes')}</label>
                    <textarea id={`req-notes-${r.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </div>
                  <div className="btn-row">
                    <button type="submit" className="btn btn-primary btn-small" disabled={busyId === r.id}>{t('requests.createListing')}</button>
                    <button type="button" className="btn btn-small" onClick={close}>{t('requests.cancel')}</button>
                  </div>
                </form>
              )}

              {isActive && active.mode === 'decline' && (
                <form onSubmit={(e) => { e.preventDefault(); decline(r); }}>
                  <div className="field">
                    <label htmlFor={`req-note-${r.id}`}>{t('requests.declineNote')}</label>
                    <input id={`req-note-${r.id}`} type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                  </div>
                  <div className="btn-row">
                    <button type="submit" className="btn btn-primary btn-small" disabled={busyId === r.id}>{t('requests.confirmDecline')}</button>
                    <button type="button" className="btn btn-small" onClick={close}>{t('requests.cancel')}</button>
                  </div>
                </form>
              )}
              <FieldError>{error && error.id === r.id ? error.msg : ''}</FieldError>
            </div>
          </section>
        );
      })}
    </div>
  );
}
