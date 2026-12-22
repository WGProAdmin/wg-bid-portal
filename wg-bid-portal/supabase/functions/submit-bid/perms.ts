// What each kind of signed-in staff account may do in the bid portal admin area.
// Shared by bids-admin (enforces it on every action) and submit-bid (reports it to the page so it shows the right tabs).
// Keep the two copies identical.
//
//   view       open the admin page and read listings and bids
//   listings   search properties, add and cancel listings
//   prospects  add and edit potential properties, put them up for bid
//   requests   work the queue of cleaner requests for unlisted properties
//   decide     approve and deny bids, link a prospect to its onboarded property (both change payout pricing)
//
// Cleaner portal accounts keep what they had: admins and regional directors can do everything.
// Property database logins: admin can do everything; onboarding can list and manage prospects and requests but not
// approve bids; every other hub role has no access here.

export type Perm = 'view' | 'listings' | 'prospects' | 'requests' | 'decide';

const ALL: Perm[] = ['view', 'listings', 'prospects', 'requests', 'decide'];

export function permsFor(kind: 'portal' | 'hub', role: string): Perm[] {
  if (kind === 'portal') return role === 'admin' || role === 'teamlead' ? [...ALL] : [];
  if (role === 'admin') return [...ALL];
  if (role === 'onboarding') return ['view', 'listings', 'prospects', 'requests'];
  return [];
}
