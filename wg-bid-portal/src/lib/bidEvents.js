import { money } from './format.js';

// bid_events rows come from submit-bid (submitted) and bids-admin (approved, auto_denied, denied, listing_cancelled).
const actorName = (e) => e.detail?.actor_name || (e.actor === 'guest' ? 'guest' : e.actor || '');
const amountOf = (e) => e.detail?.payout_amount ?? e.detail?.bid_amount ?? e.detail?.amount ?? null;

// One translated sentence for the dashboard history list.
export function eventLine(t, e, bidsById) {
  const d = e.detail || {};
  const cleaner = bidsById.get(e.bid_id)?.cleaner_name || (e.event === 'submitted' && d.actor_name) || t('history.unknownCleaner');
  const vars = { cleaner, by: actorName(e), amount: money(amountOf(e)), n: d.pending_bids ?? 0 };
  if (e.event === 'submitted') return t(e.actor === 'guest' ? 'history.submittedGuest' : 'history.submitted', vars);
  if (e.event === 'approved') {
    const parts = [t('history.approved', vars)];
    if (d.original_bid_amount != null && Number(d.original_bid_amount) !== Number(d.payout_amount)) parts.push(t('history.originalBid', { amount: money(d.original_bid_amount) }));
    if (d.auto_denied > 0) parts.push(t('history.autoCount', { n: d.auto_denied }));
    return parts.join(' ');
  }
  if (['auto_denied', 'denied', 'listing_cancelled'].includes(e.event)) return t('history.' + e.event, vars);
  return e.event;
}

// CSV cell: the events for one bid plus listing-wide events, oldest first, in a fixed English format.
export function historyCell(listing, bid) {
  return (listing.events || [])
    .filter((e) => !e.bid_id || e.bid_id === bid?.id)
    .slice()
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .map((e) => {
      const amount = amountOf(e);
      return [e.created_at, e.event, amount != null ? money(amount) : '', actorName(e) && `by ${actorName(e)}`].filter(Boolean).join(' ');
    })
    .join('; ');
}
