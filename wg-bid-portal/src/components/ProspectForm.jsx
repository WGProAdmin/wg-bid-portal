import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { saveProspect } from '../lib/adminApi.js';
import { FieldError } from './States.jsx';

const blank = (p) => ({
  name: p?.name || '',
  address: p?.address || '',
  city: p?.city || '',
  state: p?.state || '',
  zip_code: p?.zip_code || '',
  market: p?.market || '',
  property_type: p?.property_type || '',
  bedrooms: p?.bedrooms ?? '',
  bathrooms: p?.bathrooms ?? '',
  square_footage: p?.square_footage ?? '',
  listing_link: p?.listing_link || '',
  internal_notes: p?.internal_notes || '',
});

// Add or edit a property that has been quoted but has not onboarded yet. The server checks every field again.
export default function ProspectForm({ prospect, onSaved, onClose, onAuthError }) {
  const { t } = useI18n();
  const [form, setForm] = useState(() => blank(prospect));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const uid = prospect ? prospect.id : 'new';
  const id = (name) => `prospect-${uid}-${name}`;

  const validate = () => {
    if (form.name.trim().length < 2) return t('prospects.errors.name');
    const whole = (v) => v === '' || (Number.isInteger(Number(v)) && Number(v) >= 0);
    if (!whole(form.bedrooms) || !whole(form.square_footage)) return t('prospects.errors.numbers');
    if (form.bathrooms !== '' && (!(Number(form.bathrooms) >= 0) || (Number(form.bathrooms) * 2) % 1 !== 0)) return t('prospects.errors.baths');
    if (form.listing_link.trim() && !/^https?:\/\//i.test(form.listing_link.trim())) return t('prospects.errors.link');
    return '';
  };

  const submit = async (e) => {
    e.preventDefault();
    const problem = validate();
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await saveProspect({ ...(prospect ? { id: prospect.id } : {}), ...form });
      onSaved();
    } catch (err) {
      if (err.code === 'not_admin' || err.code === 'session_expired') onAuthError(err.code);
      else setError(t(err.code === 'forbidden' ? 'admin.forbidden' : 'admin.actionError'));
    } finally {
      setBusy(false);
    }
  };

  const text = (key, label, extra = {}) => (
    <div className="field">
      <label htmlFor={id(key)}>{t(label)}</label>
      <input id={id(key)} type="text" value={form[key]} onChange={(e) => set(key, e.target.value)} {...extra} />
    </div>
  );

  return (
    <div className="panel">
      <div className="panel-head">
        <h3>{prospect ? t('prospects.edit') : t('prospects.add')}</h3>
        <button type="button" className="btn btn-small" onClick={onClose}>{t('prospects.close')}</button>
      </div>
      <form onSubmit={submit} noValidate>
        {text('name', 'prospects.name', { maxLength: 200 })}
        {text('address', 'prospects.address', { maxLength: 300, autoComplete: 'off' })}
        <div className="form-grid">
          {text('city', 'prospects.city', { maxLength: 100 })}
          {text('state', 'prospects.state', { maxLength: 50 })}
          {text('zip_code', 'prospects.zip', { maxLength: 20 })}
          {text('market', 'prospects.market', { maxLength: 100 })}
          {text('property_type', 'prospects.type', { maxLength: 100 })}
          <div className="field">
            <label htmlFor={id('square_footage')}>{t('prospects.sqft')}</label>
            <input id={id('square_footage')} type="number" inputMode="numeric" min="0" step="1" value={form.square_footage} onChange={(e) => set('square_footage', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={id('bedrooms')}>{t('prospects.bedrooms')}</label>
            <input id={id('bedrooms')} type="number" inputMode="numeric" min="0" step="1" value={form.bedrooms} onChange={(e) => set('bedrooms', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={id('bathrooms')}>{t('prospects.bathrooms')}</label>
            <input id={id('bathrooms')} type="number" inputMode="decimal" min="0" step="0.5" value={form.bathrooms} onChange={(e) => set('bathrooms', e.target.value)} />
          </div>
        </div>
        {text('listing_link', 'prospects.link', { type: 'url', maxLength: 500, inputMode: 'url', autoComplete: 'off' })}
        <div className="field">
          <label htmlFor={id('internal_notes')}>{t('prospects.notes')}</label>
          <textarea id={id('internal_notes')} maxLength={2000} value={form.internal_notes} onChange={(e) => set('internal_notes', e.target.value)} />
        </div>
        <FieldError>{error}</FieldError>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('prospects.saving') : t('prospects.save')}</button>
      </form>
    </div>
  );
}
