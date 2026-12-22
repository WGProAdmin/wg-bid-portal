import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { portalConfigured } from '../lib/config.js';
import { money } from '../lib/format.js';
import { approveBid, cancelListing, denyBid, listListings, listRequests } from '../lib/adminApi.js';
import { useAuth } from '../auth/AuthContext.jsx';
import ExportPanel from '../components/ExportPanel.jsx';
import ListingForm from '../components/ListingForm.jsx';
import ListingGroup from '../components/ListingGroup.jsx';
import ProspectsPanel from '../components/ProspectsPanel.jsx';
import RequestsPanel from '../components/RequestsPanel.jsx';
import { Empty, Loading, Notice } from '../components/States.jsx';

export default function AdminPage() {
  const { t } = useI18n();
  const { userId, profile, can, signOut, endSession } = useAuth();
  const [tab, setTab] = useState('listings');
  const [denied, setDenied] = useState(false); // the server refused this account (for example its role changed after sign-in)
  const [notice, setNotice] = useState('');
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [requests, setRequests] = useState([]);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const canRequests = can('requests');
  const tabs = useMemo(() => [
    can('view') && 'listings',
    canRequests && 'requests',
    can('prospects') && 'prospects',
  ].filter(Boolean), [can, canRequests]);
  const current = tabs.includes(tab) ? tab : tabs[0];

  useEffect(() => {
    setDenied(false);
    setListings([]);
    setRequests([]);
    setRequestsLoaded(false);
    setTab('listings');
    if (userId) setNotice('');
  }, [userId]);

  // A refused account keeps its session; only an expired one is ended, and the sign-in screen says why.
  const authFailed = useCallback((code) => {
    if (code === 'not_admin') { setDenied(true); setListings([]); return; }
    endSession('admin_session_expired');
  }, [endSession]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      setListings(await listListings());
    } catch (err) {
      console.error('Listings load failed:', err);
      if (err.code === 'not_admin' || err.code === 'session_expired') authFailed(err.code); else setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [authFailed]);

  const loadRequests = useCallback(async () => {
    setRequestsLoading(true);
    setRequestsError(false);
    try {
      setRequests(await listRequests());
      setRequestsLoaded(true);
    } catch (err) {
      console.error('Requests load failed:', err);
      if (err.code === 'not_admin' || err.code === 'session_expired') authFailed(err.code); else setRequestsError(true);
    } finally {
      setRequestsLoading(false);
    }
  }, [authFailed]);

  useEffect(() => { if (userId) load(); }, [userId, load]);
  useEffect(() => { if (userId && canRequests) loadRequests(); }, [userId, canRequests, loadRequests]);

  // Putting a request on the board adds a listing, so both lists refresh together.
  const requestsChanged = useCallback(() => Promise.all([loadRequests(), load()]), [loadRequests, load]);

  const run = async (id, fn) => {
    setBusyId(id);
    try { await fn(); await load(); } catch (err) {
      console.error('Admin action failed:', err);
      if (err.code === 'not_admin' || err.code === 'session_expired') authFailed(err.code);
      else setNotice(t(err.code === 'forbidden' ? 'admin.forbidden' : 'admin.actionError'));
    } finally { setBusyId(null); }
  };

  const onApprove = (listing, bid) => {
    const key = listing.is_prospect ? 'admin.confirmApproveProspect' : 'admin.confirmApprove';
    const msg = t(key, { name: bid.cleaner_name || bid.user_id, amount: money(bid.bid_amount) });
    if (window.confirm(msg)) run(bid.id, () => approveBid({ bid_id: bid.id, listing_id: listing.id, payout_amount: bid.bid_amount, awarded_user_id: bid.user_id }));
  };
  const onDeny = (bid) => { if (window.confirm(t('admin.confirmDeny'))) run(bid.id, () => denyBid(bid.id)); };
  const onCancel = (listing) => { if (window.confirm(t('admin.confirmCancel'))) run(listing.id, () => cancelListing(listing.id)); };

  const allBids = useMemo(() => listings.flatMap((l) => l.bids), [listings]);
  const pending = allBids.filter((b) => b.status === 'pending').length;
  const waitingRequests = requestsLoaded ? requests.filter((r) => r.status === 'pending').length : (profile?.pending_requests ?? 0);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return listings.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [l.property?.name, l.property?.property_id, l.property?.address, l.property?.city, ...l.bids.flatMap((b) => [b.cleaner_name, b.cleaner_email, b.cleaner_phone])].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [listings, statusFilter, search]);

  if (!portalConfigured) return <Notice>{t('admin.notConfigured')}</Notice>;
  if (denied) {
    return (
      <div className="login">
        <div className="panel">
          <h3 style={{ marginBottom: 14 }}>{t('admin.title')}</h3>
          <Notice>{t('admin.notAdmin')}</Notice>
          <button type="button" className="btn" onClick={signOut}>{t('admin.switchAccount')}</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{t('admin.title')}</h2>
          <div className="gold-rule" />
          <p className="sub">{t('admin.summary', { listings: listings.length, bids: allBids.length, pending })}</p>
        </div>
        {current === 'listings' && (
          <div className="btn-row">
            <button className="btn" onClick={() => setShowExport(!showExport)}><Download size={16} aria-hidden="true" />{t('admin.exportTitle')}</button>
            {can('listings') && <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={16} aria-hidden="true" />{t('admin.addListing')}</button>}
          </div>
        )}
      </div>

      {tabs.length > 1 && (
        <div className="tabs" role="tablist" aria-label={t('admin.title')}>
          {tabs.map((id) => (
            <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={current === id} aria-controls={`panel-${id}`} className="tab" onClick={() => setTab(id)}>
              {t('admin.tabs.' + id)}
              {id === 'requests' && waitingRequests > 0 && <span className="tab-badge" aria-label={String(waitingRequests)}>{waitingRequests}</span>}
            </button>
          ))}
        </div>
      )}

      {notice && <Notice>{notice}</Notice>}

      {current === 'listings' && (
        <div role="tabpanel" id="panel-listings" aria-labelledby="tab-listings">
          <p className="muted" style={{ marginBottom: 14, fontSize: '0.85rem' }}>{t('admin.legacyNote')}</p>

          {showExport && <ExportPanel listings={listings} />}
          {showForm && can('listings') && <ListingForm onClose={() => setShowForm(false)} onCreated={() => { setShowForm(false); load(); }} onAuthError={authFailed} />}

          <div className="filter-bar">
            <div className="field">
              <label htmlFor="status-filter">{t('admin.filters')}</label>
              <select id="status-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">{t('admin.allStatuses')}</option>
                {['open', 'filled', 'cancelled'].map((s) => <option key={s} value={s}>{t('status.' + s)}</option>)}
              </select>
            </div>
            <div className="field" style={{ flex: '1 1 240px' }}>
              <label htmlFor="admin-search">{t('admin.search')}</label>
              <input id="admin-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <span className="filter-count">{t('admin.showing', { shown: visible.length, total: listings.length })}</span>
          </div>

          {loading && listings.length === 0 && <Loading label={t('common.loading')} />}
          {loadError && <Notice>{t('admin.loadError')}</Notice>}
          {!loading && !loadError && visible.length === 0 && <Empty title={t('admin.noListings')} body={t('admin.noListingsBody')} />}
          {visible.map((l) => (
            <ListingGroup
              key={l.id}
              listing={l}
              busyId={busyId}
              canDecide={can('decide')}
              canList={can('listings')}
              onApprove={onApprove}
              onDeny={onDeny}
              onCancel={onCancel}
            />
          ))}
        </div>
      )}

      {current === 'requests' && (
        <div role="tabpanel" id="panel-requests" aria-labelledby="tab-requests">
          <RequestsPanel
            requests={requests}
            loading={requestsLoading}
            loadError={requestsError}
            onChanged={requestsChanged}
            onAuthError={authFailed}
            canSeeContacts={can('decide')}
          />
        </div>
      )}

      {current === 'prospects' && (
        <div role="tabpanel" id="panel-prospects" aria-labelledby="tab-prospects">
          <ProspectsPanel can={can} onAuthError={authFailed} onListingsChanged={load} />
        </div>
      )}
    </div>
  );
}
