import { createHmac, timingSafeEqual } from 'node:crypto';

const fail = () => { throw new Error('Telegram identity could not be verified'); };
const cleanId = x => /^[1-9]\d{0,15}$/.test(String(x));
export function telegramIdentity(raw, botToken, adminIds, now = Math.floor(Date.now() / 1000)) {
  if (typeof raw !== 'string' || raw.length > 8192 || typeof botToken !== 'string' || !botToken) return fail();
  const params = Array.from(new URLSearchParams(raw));
  const fields = new Map(params);
  if (params.length !== fields.size) return fail();
  const hash = fields.get('hash');
  const at = fields.get('auth_date');
  if (!/^[a-f\d]{64}$/i.test(hash ?? '') || !/^\d{1,12}$/.test(at ?? '') || now - Number(at) > 300 || Number(at) > now + 30) return fail();
  fields.delete('hash');
  const data = [...fields].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => k + '=' + v).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(data).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return fail();
  let user;
  try { user = JSON.parse(fields.get('user')); } catch { return fail(); }
  if (!Number.isSafeInteger(user?.id) || !cleanId(user.id)) return fail();
  const id = String(user.id);
  return { telegramId: id, canOpenAdmin: String(adminIds ?? '').split(/[\s,;]+/).filter(cleanId).includes(id) };
}
