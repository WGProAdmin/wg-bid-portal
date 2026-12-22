import { useState } from 'react';
import { Search } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { searchProperties } from '../lib/adminApi.js';
import { FieldError } from './States.jsx';

// Search the property database by name, property ID, address or city and pick one. Used to add a listing and to link a
// potential property to the property it became. `blockOpen` greys out properties that already have an open listing.
export default function PropertyPicker({ idPrefix, onPick, onAuthError, blockOpen = false }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');

  const runSearch = async (e) => {
    e.preventDefault();
    setError('');
    setSearching(true);
    try {
      setResults(await searchProperties(query.trim()));
    } catch (err) {
      if (err.code === 'not_admin' || err.code === 'session_expired') onAuthError(err.code);
      else setError(t(err.code === 'forbidden' ? 'admin.forbidden' : 'admin.actionError'));
    } finally {
      setSearching(false);
    }
  };

  return (
    <form onSubmit={runSearch}>
      <div className="field">
        <label htmlFor={`${idPrefix}-search`}>{t('admin.propertySearch')}</label>
        <input id={`${idPrefix}-search`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <button className="btn btn-primary" type="submit" disabled={searching}>
        <Search size={16} aria-hidden="true" />{searching ? t('admin.searching') : t('admin.searchButton')}
      </button>
      <FieldError>{error}</FieldError>
      {results && (results.length === 0
        ? <p className="muted" style={{ marginTop: 10 }}>{t('admin.noResults')}</p>
        : (
          <ul className="result-list">
            {results.map((p) => (
              <li key={p.id}>
                <span>
                  <strong>{p.name}</strong>{' '}
                  {p.property_id && <span className="code" title={t('property.code')}>{p.property_id}</span>}{' '}
                  {p.review_status === 'pending' && <span className="pill">{t('admin.onboardingTag')}</span>}{' '}
                  <span className="muted">{[p.address, p.city, p.state].filter(Boolean).join(', ')}</span>
                </span>
                {blockOpen && p.has_open_listing
                  ? <span className="muted">{t('admin.alreadyOpen')}</span>
                  : <button type="button" className="btn btn-small" onClick={() => onPick(p)}>{t('admin.selectProperty')}</button>}
              </li>
            ))}
          </ul>
        ))}
    </form>
  );
}
