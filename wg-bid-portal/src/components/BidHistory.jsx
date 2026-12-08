import { useState } from 'react';
import { ChevronDown, ChevronUp, History } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { eventLine } from '../lib/bidEvents.js';
import { formatDateTime } from '../lib/format.js';

export default function BidHistory({ listing }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const events = listing.events || [];
  if (!events.length) return null;
  const bidsById = new Map(listing.bids.map((b) => [b.id, b]));
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    <div className="history">
      <button type="button" className="history-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <History size={15} aria-hidden="true" />{t('history.title', { n: events.length })}<Chevron size={15} aria-hidden="true" />
      </button>
      {open && (
        <ol>
          {events.map((e) => (
            <li key={e.id}>
              <time dateTime={e.created_at}>{formatDateTime(e.created_at, lang)}</time>
              <span>{eventLine(t, e, bidsById)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
