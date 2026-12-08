// Resolves who is calling an edge function.
//   1) A Supabase Auth session token in the Authorization header (preferred).
//   2) The legacy actor {id, password} in the request body, compared with users.password.
//      The legacy path is removed at the Auth cutover; callers do not change when that happens.
// A request that carries a valid token never falls back to the body actor, so the two cannot be mixed.
// `extra` lists additional users columns the caller needs on the result (for example assigned_locations).
// Copied from bids-admin; keep the two files identical.

export type Me = { id: string; role: string; email: string | null; notification_email: string | null; name: string | null; [extra: string]: any };
export type Resolved = { me?: Me; reason?: string; via: 'token' | 'legacy' };

const BASE = ['id', 'role', 'email', 'notification_email', 'name'];
const TOKEN_TTL_MS = 30_000;
const tokenCache = new Map<string, { at: number; result: { me?: Me; reason?: string } }>();

function bearer(req: Request): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
  return m ? m[1] : null;
}

function cols(...lists: string[][]): string {
  return Array.from(new Set(lists.flat())).join(', ');
}

function shape(row: any, extra: string[]): Me {
  const me: Me = { id: row.id, role: row.role, email: row.email ?? null, notification_email: row.notification_email ?? null, name: row.name ?? null };
  for (const k of extra) me[k] = row[k];
  return me;
}

// Returns null when the header is not a usable user token (anon key, expired, malformed, or no linked user),
// so the caller can fall back to the legacy actor.
async function fromToken(admin: any, token: string, extra: string[]): Promise<{ me?: Me; reason?: string } | null> {
  const key = token + '|' + extra.join(',');
  const hit = tokenCache.get(key);
  if (hit && Date.now() - hit.at < TOKEN_TTL_MS) return hit.result;

  let authId: string | null = null;
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (!error && data && data.user && data.user.id) authId = data.user.id;
  } catch (e) {
    console.error('ACTOR_CHECK token lookup failed:', String(e));
  }
  if (!authId) return null;

  const { data: row, error } = await admin.from('users').select(cols(BASE, ['status'], extra)).eq('auth_user_id', authId).maybeSingle();
  if (error || !row) {
    console.warn('ACTOR_CHECK token valid but no linked user row');
    return null;
  }
  const result: { me?: Me; reason?: string } =
    String(row.status || '').toLowerCase() === 'inactive' ? { reason: 'inactive' } : { me: shape(row, extra) };
  if (tokenCache.size > 500) tokenCache.clear();
  tokenCache.set(key, { at: Date.now(), result });
  return result;
}

async function fromLegacy(admin: any, actor: any, extra: string[]): Promise<{ me?: Me; reason?: string }> {
  if (!actor || typeof actor !== 'object' || !actor.id || !actor.password) return { reason: 'missing_actor' };
  const { data, error } = await admin.from('users').select(cols(BASE, ['password'], extra)).eq('id', String(actor.id)).maybeSingle();
  if (error || !data) return { reason: 'unknown_actor' };
  if (data.password !== actor.password) return { reason: 'bad_credentials' };
  return { me: shape(data, extra) };
}

// `fn` (optional) is the calling function's name; when given, every call logs one ACTOR_CHECK line with how the
// caller was identified (via=token or via=legacy), which is how legacy traffic is measured before the cutover.
export async function resolveActor(admin: any, req: Request, actor: any, extra: string[] = [], fn = ''): Promise<Resolved> {
  const token = bearer(req);
  let out: Resolved | null = null;
  if (token) {
    const t = await fromToken(admin, token, extra);
    if (t) out = { ...t, via: 'token' };
  }
  if (!out) out = { ...(await fromLegacy(admin, actor, extra)), via: 'legacy' };
  if (fn) {
    if (out.me) console.log(`ACTOR_CHECK OK fn=${fn} via=${out.via}`);
    else console.warn(`ACTOR_CHECK FAIL fn=${fn} via=${out.via} reason=${out.reason || 'unverified'}`);
  }
  return out;
}
