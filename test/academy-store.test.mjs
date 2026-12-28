import { AcademyStore, academyOrders, toOrder } from '../academy-store.js';
import { planExpiryRun } from '../expiry-plan.js';

let fail = 0;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) fail++; };

const NOW = Date.parse('2027-01-10T05:30:00Z');
const unix = iso => Date.parse(iso) / 1000;
const row = fields => ({ id: 1, status: 'completed', is_old: false, name: 'Sari', email: 'sari@example.com', product: 'Crypto Teknikal Academy - 3 Bulan', amount: 799000,
  created_at: unix('2026-10-10T02:00:00Z'), paid_at: unix('2026-10-10T02:01:00Z'), expires_on: '2027-01-10', discord_id: '', discord_name: '', activation_code: 'code-1',
  activated_at: null, role_removed_at: null, linked_discord_id: '', linked_discord_name: '', ...fields });
const member = fields => ({ email: 'sari@example.com', name: 'Sari', discord_id: null, discord_name: '', active: true, lifetime: false, ends_at: unix('2027-04-10T05:00:00Z'), plan_name: '3 Bulan', since: 1, ...fields });

function academy({ rows = [], members = [], failures = [], pageSize = 500 } = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, ...options });
    const failure = failures.shift();
    if (failure) return { ok: false, status: failure };
    const u = new URL(url);
    if (options.method === 'POST') return { ok: true, json: async () => ({ ok: true }) };
    const key = u.pathname.endsWith('members') ? 'members' : 'orders';
    const status = u.searchParams.get('status');
    const all = key === 'members' ? members : rows.filter(r => !status || r.status === status);
    const from = Number(u.searchParams.get('offset'));
    return { ok: true, json: async () => ({ [key]: all.slice(from, from + pageSize), more: all.length > from + pageSize }) };
  };
  return { calls, store: new AcademyStore({ url: 'https://academy.example/', token: 'secret', fetcher, wait: async () => {}, now: () => NOW }) };
}

let a = academy({ rows: [row({ id: 1 }), row({ id: 2 }), row({ id: 3 })], pageSize: 2 });
check('pages are followed to the end', (await a.store.getAllOrders('completed')).length === 3);
check('the token goes in the header, never the address', a.calls.every(c => c.headers.Authorization === 'Bearer secret' && !c.url.includes('secret')));

a = academy({ failures: [502, 429] });
check('a passing failure is tried again', (await a.store.getAllOrders('finished')).length === 0 && a.calls.length === 3);
a = academy({ failures: [401] });
check('a refusal is not tried again', await a.store.getAllOrders('finished').then(() => false, e => e.status === 401) && a.calls.length === 1);

a = academy({ rows: [row({ discord_id: '111' })] });
let plan = planExpiryRun(await a.store.getAllOrders('completed'), '2027-01-10');
check('a store membership ending today loses the role', plan.results.length === 1 && plan.results[0].action === 'remove');
a = academy({ rows: [row({ discord_id: '111' })], members: [member()] });
plan = planExpiryRun(await a.store.getAllOrders('completed'), '2027-01-10');
check('one renewed on the Academy keeps it, Discord linked there or not', plan.results.length === 1 && plan.results[0].action === 'keep_active_order');
check('one renewed is not among the unrenewed', (await a.store.unrenewedOrders()).length === 0);
a = academy({ rows: [row({ id: 1, discord_id: '111' }), row({ id: 2, email: 'b@example.com' }), row({ id: 3, email: 'c@example.com', expires_on: '' })], members: [member({ email: 'baru@example.com', discord_id: '111' }), member({ email: 'b@example.com', active: false })] });
check('renewing with another email counts by Discord, and a lapsed Academy membership does not', (await a.store.unrenewedOrders()).map(o => o.id).join() === '2,3');

const today = '2027-01-10';
check('an Academy membership is never the bot\'s to end', academyOrders([member({ discord_id: '9', ends_at: unix('2027-01-10T05:00:00Z') }), member({ discord_id: '9', active: false })], [], today).length === 0);
check('an Academy Lifetime has no end', toOrder(row()).meta_data.some(m => m.key === 'expiry_date') && !academyOrders([member({ discord_id: '9', lifetime: true, ends_at: null })], [], today)[0].meta_data.some(m => m.key === 'expiry_date'));

a = academy({ rows: [row({ id: 5 }), row({ id: 6, activation_code: 'used', discord_id: '7' }), row({ id: 7, activation_code: 'old', is_old: true })] });
check('an unused code finds its order', (await a.store.findOrderByUUID('code-1'))?.orderId === 5);
check('a used, old or empty code finds none', (await Promise.all(['used', 'old', ''].map(c => a.store.findOrderByUUID(c)))).every(found => found === null));

a = academy({ rows: [row({ id: 1, linked_discord_id: '8', expires_on: '' }), row({ id: 2, linked_discord_id: '8' }), row({ id: 3, linked_discord_id: '8', discord_id: '8', expires_on: '' }), row({ id: 4, expires_on: '' })] });
check('only a running order linked and not activated is due', (await a.store.findLinkedOrders()).map(o => o.id).join() === '1');

await a.store.activateOrder(1, { id: '8', tag: 'sari' });
await a.store.markOrderFinished(1);
const [activated, finished] = a.calls.slice(-2);
check('writes go to their own routes', activated.url.endsWith('/api/bot/store-orders/1/activate') && JSON.parse(activated.body).discord_id === '8' && finished.url.endsWith('/api/bot/store-orders/1/finish'));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
process.exitCode = fail ? 1 : 0;
