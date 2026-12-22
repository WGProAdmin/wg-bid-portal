import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { createListing } from '../lib/adminApi.js';
import { FieldError } from './States.jsx';
import PropertyPicker from './PropertyPicker.jsx';

export default function ListingForm({ onCreated, onClose, onAuthError }) {
  const { t } = useI18n();
  const [picked, setPicked] = useState(null);
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleError = (err) => {
    if (err.code === 'not_admin' || err.code === 'session_expired') { onAuthError(err.code); return; }
    setError(t(err.code === 'forbidden' ? 'admin.forbidden' : 'admin.actionError'));
  };

  const wholeOrBlank = (v) => (v === '' ? null : Number(v));
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const lo = wholeOrBlank(min);
    const hi = wholeOrBlank(max);
    const bad = [lo, hi].some((n) => n !== null && (!Number.isInteger(n) || n <= 0)) || (lo !== null && hi !== null && lo > hi);
    if (!picked || bad) { setError(t('bid.errors.amount')); return; }
    setBusy(true);
    try {
      await createListing({ property_id: picked.id, target_payout_min: lo, target_payout_max: hi, notes_for_cleaners: notes.trim() || null });
      onCreated();
    } catch (err) { handleError(err); } finally { setBusy(false); }
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <h3>{t('admin.addListing')}</h3>
        <button className="btn btn-small" onClick={onClose}>{t('admin.closeForm')}</button>
      </div>

      {!picked && <PropertyPicker idPrefix="listing" onPick={setPicked} onAuthError={onAuthError} blockOpen />}

      {picked && (
        <form onSubmit={submit}>
          <p style={{ marginBottom: 12 }}>
            <span className="muted">{t('admin.selected')}: </span><strong>{picked.name}</strong>{' '}
            {picked.property_id && <span className="code" title={t('property.code')}>{picked.property_id}</span>}{' '}
            <button type="button" className="btn btn-small" onClick={() => setPicked(null)}>{t('common.cancel')}</button>
          </p>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="payout-min">{t('admin.payoutMin')}</label>
              <input id="payout-min" type="number" inputMode="numeric" min="1" step="1" value={min} onChange={(e) => setMin(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="payout-max">{t('admin.payoutMax')}</label>
              <input id="payout-max" type="number" inputMode="numeric" min="1" step="1" value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="cleaner-notes">{t('admin.cleanerNotes')}</label>
            <textarea id="cleaner-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <FieldError>{error}</FieldError>
          <button className="btn btn-primary" type="submit" disabled={busy}>{t('admin.createListing')}</button>
        </form>
      )}
    </div>
  );
}
