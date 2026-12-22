import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Link2, MapPin, Plus } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { createProspectListing, linkProspect, listProspects, saveProspect } from '../lib/adminApi.js';
import { bathCount, money } from '../lib/format.js';
import ProspectForm from './ProspectForm.jsx';
import PropertyPicker from './PropertyPicker.jsx';
import { Empty, FieldError, Loading, Notice } from './States.jsx';

const STATUS_CLASS = {
  potential: 'status status-open',
  bidding: 'status status-open',
  awarded: 'status status-approved',
  onboarded: 'status status-approved',
  dropped: 'status status-denied',
};
const ORDER = { potential: 0, bidding: 1, awarded: 2, onboarded: 3, dropped: 4 };
const LINKABLE = ['potential', 'bidding', 'awarded'];
const isWebLink = (v) => /^https?:\/\//i.test(String(v || ''));

// Properties that have been quoted but are not onboarded yet. They can be put up for bid like any property. Once the
// property exists in the database, linking moves the listing over and writes the awarded payout to its pricing.
export default function ProspectsPanel({ can, onAuthError, onListingsChanged }) {
  const { t } = useI18n();
  const [prospects, setProspects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(null); // null, 'new', or the prospect being edited
  const [active, setActive] = useState(null); // { id, mode: 'bid' | 'link' }
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState(null); // { id, msg }
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      setProspects(await listProspects());
    } catch (err) {
      console.error('Prospects load failed:', err);
      if (err.code === 'not_admin' || err.code === 'session_expired') onAuthError(err.code); else setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [onAuthError]);

  useEffect(() => { load(); }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prospects
      .filter((p) => statusFilter === 'all' || p.status === statusFilter)
      .filter((p) => !q || [p.name, p.address, p.city, p.market, p.internal_notes].filter(Boolean).join(' ').toLowerCase().includes(q))
      .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));
  }, [prospects, statusFilter, search]);

  const failed = (id, err) => {
    if (err.code === 'not_admin' || err.code === 'session_expired') { onAuthError(err.code); return; }
    setError({ id, msg: t(err.code === 'forbidden' ? 'admin.forbidden' : 'admin.actionError') });
  };

  const openPanel = (id, mode) => { setActive({ id, mode }); setMin(''); setMax(''); setNotes(''); setError(null); setNotice(''); };
  const closePanel = () => { setActive(null); setError(null); };

  const putUpForBid = async (p) => {
    setError(null);
    const lo = min === '' ? null : Number(min);
    const hi = max === '' ? null : Number(max);
    const bad = [lo, hi].some((n) => n !== null && (!Number.isInteger(n) || n <= 0)) || (lo !== null && hi !== null && lo > hi);
    if (bad) { setError({ id: p.id, msg: t('bid.errors.amount') }); return; }
    setBusyId(p.id);
    try {
      await createProspectListing({ prospect_id: p.id, target_payout_min: lo, target_payout_max: hi, notes_for_cleaners: notes.trim() || null });
      closePanel();
      await Promise.all([load(), onListingsChanged()]);
    } catch (err) { failed(p.id, err); } finally { setBusyId(null); }
  };

  // Drop and restore only change the status; everything else is sent back as it is.
  const setStatus = async (p, status) => {
    setBusyId(p.id);
    setNotice('');
    try {
      await saveProspect({
        id: p.id, status, name: p.name, address: p.address, city: p.city, state: p.state, zip_code: p.zip_code, market: p.market,
        property_type: p.property_type, bedrooms: p.bedrooms, bathrooms: p.bathrooms, square_footage: p.square_footage,
        listing_link: p.listing_link, internal_notes: p.internal_notes,
      });
      await load();
    } catch (err) { failed(p.id, err); } finally { setBusyId(null); }
  };

  const link = async (p, property) => {
    const msg = p.awarded_payout != null
      ? t('prospects.linkConfirmPayout', { prospect: p.name, property: property.name, amount: money(p.awarded_payout) })
      : t('prospects.linkConfirmNone', { prospect: p.name, property: property.name });
    if (!window.confirm(msg)) return;
    setBusyId(p.id);
    setError(null);
    try {
      const res = await linkProspect(p.id, property.id);
      closePanel();
      if (res.payout != null) setNotice(t(res.pricing_updated ? 'prospects.linkedPricing' : 'prospects.linkedNoPricing', { amount: money(res.payout) }));
      else setNotice(t('prospects.linked'));
      await Promise.all([load(), onListingsChanged()]);
    } catch (err) {
      if (err.code === 'request_failed') setError({ id: p.id, msg: t('prospects.linkError') });
      else failed(p.id, err);
    } finally { setBusyId(null); }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h3>{t('prospects.title')}</h3>
          <p className="sub">{t('prospects.body')}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setForm(form === 'new' ? null : 'new'); setNotice(''); }}>
          <Plus size={16} aria-hidden="true" />{t('prospects.add')}
        </button>
      </div>

      {notice && <Notice>{notice}</Notice>}
      {form && (
        <ProspectForm
          key={form === 'new' ? 'new' : form.id}
          prospect={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); load(); }}
          onAuthError={onAuthError}
        />
      )}

      <div className="filter-bar">
        <div className="field">
          <label htmlFor="prospect-status">{t('prospects.statusLabel')}</label>
          <select id="prospect-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">{t('prospects.allStatuses')}</option>
            {Object.keys(ORDER).map((s) => <option key={s} value={s}>{t('prospects.status.' + s)}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: '1 1 240px' }}>
          <label htmlFor="prospect-search">{t('prospects.search')}</label>
          <input id="prospect-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <span className="filter-count">{t('admin.showing', { shown: visible.length, total: prospects.length })}</span>
      </div>

      {loadError && <Notice>{t('prospects.loadError')}</Notice>}
      {loading && prospects.length === 0 && <Loading label={t('common.loading')} />}
      {!loading && !loadError && visible.length === 0 && <Empty title={t('prospects.emptyTitle')} body={t('prospects.emptyBody')} />}

      {visible.map((p) => {
        const isActive = active && active.id === p.id;
        const where = [p.address, p.city, p.state].filter(Boolean).join(', ');
        const baths = bathCount(p.bathrooms, 0);
        const facts = [p.market, p.bedrooms ? `${p.bedrooms} bd` : '', baths ? `${baths} ba` : '', p.square_footage ? `${Number(p.square_footage).toLocaleString('en-US')} sq ft` : ''].filter(Boolean).join(' · ');
        return (
          <section className="listing" key={p.id}>
            <div className="listing-head">
              <div>
                <div className="title-row"><h3>{p.name}</h3></div>
                <div className="meta">
                  {where && <><MapPin size={13} aria-hidden="true" style={{ verticalAlign: '-2px' }} /> {where}</>}
                  {where && facts && ' · '}{facts}
                </div>
              </div>
              <span className={STATUS_CLASS[p.status] || 'status'}>{t('prospects.status.' + p.status)}</span>
            </div>

            <div style={{ padding: 16, display: 'grid', gap: 8 }}>
              {isWebLink(p.listing_link) && (
                <a className="link-row" href={p.listing_link} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} aria-hidden="true" />{t('property.listing')}
                </a>
              )}
              {p.internal_notes && <div className="muted" style={{ fontSize: '0.88rem' }}>{p.internal_notes}</div>}
              {p.awarded_payout != null && <div><strong>{t('prospects.awarded', { amount: money(p.awarded_payout) })}</strong></div>}
              {p.matched_property && <div>{t('prospects.matched', { name: `${p.matched_property.name}${p.matched_property.property_id ? ` (${p.matched_property.property_id})` : ''}` })}</div>}
              {p.pending_bids > 0 && <div className="muted">{t('prospects.pendingBids', { n: p.pending_bids })}</div>}

              {!isActive && (
                <div className="btn-row">
                  {p.status === 'potential' && (
                    <button type="button" className="btn btn-primary btn-small" onClick={() => openPanel(p.id, 'bid')}>{t('prospects.putUpForBid')}</button>
                  )}
                  {can('decide') && LINKABLE.includes(p.status) && (
                    <button type="button" className="btn btn-small" onClick={() => openPanel(p.id, 'link')}><Link2 size={14} aria-hidden="true" />{t('prospects.linkTo')}</button>
                  )}
                  <button type="button" className="btn btn-small" onClick={() => { setForm(p); setNotice(''); }}>{t('prospects.edit')}</button>
                  {p.status === 'potential' && (
                    <button type="button" className="btn btn-small" disabled={busyId === p.id} onClick={() => setStatus(p, 'dropped')}>{t('prospects.drop')}</button>
                  )}
                  {p.status === 'dropped' && (
                    <button type="button" className="btn btn-small" disabled={busyId === p.id} onClick={() => setStatus(p, 'potential')}>{t('prospects.restore')}</button>
                  )}
                </div>
              )}

              {isActive && active.mode === 'bid' && (
                <form onSubmit={(e) => { e.preventDefault(); putUpForBid(p); }}>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor={`pb-min-${p.id}`}>{t('admin.payoutMin')}</label>
                      <input id={`pb-min-${p.id}`} type="number" inputMode="numeric" min="1" step="1" value={min} onChange={(e) => setMin(e.target.value)} />
                    </div>
                    <div className="field">
                      <label htmlFor={`pb-max-${p.id}`}>{t('admin.payoutMax')}</label>
                      <input id={`pb-max-${p.id}`} type="number" inputMode="numeric" min="1" step="1" value={max} onChange={(e) => setMax(e.target.value)} />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor={`pb-notes-${p.id}`}>{t('admin.cleanerNotes')}</label>
                    <textarea id={`pb-notes-${p.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </div>
                  <div className="btn-row">
                    <button type="submit" className="btn btn-primary btn-small" disabled={busyId === p.id}>{t('prospects.createListing')}</button>
                    <button type="button" className="btn btn-small" onClick={closePanel}>{t('requests.cancel')}</button>
                  </div>
                </form>
              )}

              {isActive && active.mode === 'link' && (
                <div>
                  <p className="hint" style={{ marginBottom: 8 }}>{t('prospects.linkHelp')}</p>
                  <PropertyPicker idPrefix={`link-${p.id}`} onPick={(property) => link(p, property)} onAuthError={onAuthError} />
                  <button type="button" className="btn btn-small" style={{ marginTop: 10 }} onClick={closePanel}>{t('requests.cancel')}</button>
                </div>
              )}

              <FieldError>{error && error.id === p.id ? error.msg : ''}</FieldError>
            </div>
          </section>
        );
      })}
    </div>
  );
}
