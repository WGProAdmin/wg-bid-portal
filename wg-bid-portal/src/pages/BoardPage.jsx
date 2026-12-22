import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { fetchBoard } from '../lib/boardApi.js';
import { boardConfigured } from '../lib/config.js';
import PropertyCard from '../components/PropertyCard.jsx';
import RequestPanel from '../components/RequestPanel.jsx';
import { Empty, Loading, Notice } from '../components/States.jsx';

// Every word typed has to appear somewhere in the property's name, ID, address, city, state, ZIP or market.
const searchText = (r) => [r.property_name, r.property_code, r.address, r.city, r.state, r.zip_code, r.market_name, r.region]
  .filter(Boolean).join(' ').toLowerCase();

export default function BoardPage() {
  const { t } = useI18n();
  const [rows, setRows] = useState([]);
  const [market, setMarket] = useState('all');
  const [search, setSearch] = useState('');
  const [state, setState] = useState(boardConfigured ? 'loading' : 'unconfigured');

  useEffect(() => {
    if (!boardConfigured) return;
    let live = true;
    fetchBoard()
      .then((data) => { if (live) { setRows(data); setState('ready'); } })
      .catch((err) => { console.error('Board load failed:', err); if (live) setState('error'); });
    return () => { live = false; };
  }, []);

  const markets = useMemo(() => [...new Set(rows.map((r) => r.market_name).filter(Boolean))].sort(), [rows]);
  const indexed = useMemo(() => rows.map((r) => ({ row: r, text: searchText(r) })), [rows]);
  const words = useMemo(() => search.trim().toLowerCase().split(/\s+/).filter(Boolean), [search]);
  const visible = useMemo(
    () => indexed
      .filter(({ row, text }) => (market === 'all' || row.market_name === market) && words.every((w) => text.includes(w)))
      .map(({ row }) => row),
    [indexed, market, words],
  );
  const filtering = words.length > 0 || market !== 'all';

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{t('board.title')}</h2>
          <div className="gold-rule" />
          {state === 'ready' && (
            <p className="sub">
              {filtering
                ? t('board.countFiltered', { shown: visible.length, total: rows.length })
                : t(visible.length === 1 ? 'board.count_one' : 'board.count_other', { n: visible.length })}
            </p>
          )}
        </div>
      </div>

      {state === 'ready' && <RequestPanel />}

      {state === 'ready' && rows.length > 0 && (
        <div className="filter-bar">
          <div className="field" style={{ flex: '1 1 280px' }}>
            <label htmlFor="board-search">{t('board.search')}</label>
            <input id="board-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('board.searchHint')} autoComplete="off" />
          </div>
          {markets.length > 1 && (
            <div className="field" style={{ minWidth: 220 }}>
              <label htmlFor="market">{t('board.market')}</label>
              <select id="market" value={market} onChange={(e) => setMarket(e.target.value)}>
                <option value="all">{t('board.allMarkets')}</option>
                {markets.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          )}
        </div>
      )}

      {state === 'loading' && <Loading label={t('board.loading')} />}
      {state === 'unconfigured' && <Notice>{t('board.notConfigured')}</Notice>}
      {state === 'error' && <Notice>{t('board.loadError')}</Notice>}
      {state === 'ready' && (visible.length === 0
        ? (filtering && rows.length > 0
          ? <Empty title={t('board.noMatchTitle')} body={t('board.noMatchBody')} />
          : <Empty title={t('board.emptyTitle')} body={t('board.emptyBody')} />)
        : <div className="grid">{visible.map((l) => <PropertyCard key={l.listing_id} listing={l} />)}</div>)}

    </div>
  );
}
