import { forgetOldSent, planReminders, reminderDm, reminderHtml, reminderReport, reminderSubject, sendReminderEmail, sendReminders } from '../expiry-reminder.js';

let fail = 0;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) fail++; };

const TODAY = '2026-12-28';
const order = (id, expiry, { product = 'Crypto Teknikal Academy - 3 Bulan', email = `m${id}@example.com`, discord = `d${id}`, status = 'completed', name = 'Sari' } = {}) => ({
  id, status, billing: { email, first_name: name }, line_items: [{ name: product }],
  meta_data: [{ key: 'expiry_date', value: expiry }, { key: 'discord_id', value: discord }].filter(m => m.value),
});

const due = planReminders([
  order(1, '2027-01-04'), order(2, '2026-12-31'), order(3, '2026-12-30'), order(4, '2026-12-29'), order(5, '2026-12-28'),
  order(6, '2027-01-03'), order(7, '2027-01-02'), order(8, '2026-12-27'), order(9, ''), order(10, '2026-12-29', { status: 'finished' }),
], TODAY);
check('H-7, H-3, H-2, H-1 and the day itself are due, the days between are not', due.map(r => `${r.orderId}:${r.days}`).join() === '5:0,4:1,3:2,2:3,1:7');

check('a later or Lifetime order of the same person stops it', planReminders([
  order(1, '2026-12-29', { email: 'a@example.com' }), order(2, '2027-03-29', { email: 'A@example.com ' }),
  order(3, '2026-12-29', { discord: 'same' }), order(4, '', { discord: 'same', product: 'Lifetime' }),
], TODAY).length === 0);
check('two people without an email or Discord are not one', planReminders([order(1, '2026-12-29', { email: '', discord: '' }), order(2, '', { email: '', discord: '', product: 'Lifetime' })], TODAY).length === 1);
check('"1 Tahun" is called by the Academy\'s name', planReminders([order(1, '2026-12-29', { product: 'Crypto Teknikal Academy - 1 Tahun' })], TODAY)[0].plan === '12 Bulan');

const [today, tomorrow] = due;
check('the subject says when', reminderSubject(today).endsWith('berakhir hari ini') && reminderSubject(tomorrow).endsWith('berakhir besok') && reminderSubject(due[4]).endsWith('7 hari lagi'));
for (const [label, text] of [['DM', reminderDm(tomorrow)], ['email', reminderHtml(tomorrow)]]) {
  check(`the ${label} has the date, the code and the new site's link`, ['Selasa, 29 Desember 2026', 'DISKON10', 'https://learn.cryptoteknikal.id/dashboard/membership?code=DISKON10'].every(part => text.includes(part)));
}
check('the last day says the hour it ends', reminderDm(today).includes('pukul 12.00 WIB') && !reminderDm(tomorrow).includes('pukul'));
check('a name cannot put HTML in the email', !reminderHtml({ ...today, name: '<img src=x>' }).includes('<img src=x>'));

const env = { MAIL_FROM_NAME: 'CT', MAIL_FROM_EMAIL: 'no-reply@example.com', MAIL_API_TOKEN: 't' };
const answering = body => async () => ({ ok: true, status: 200, text: async () => body });
check('Mailketing saying no is a failure', await sendReminderEmail(today, { env, fetcher: answering('{"status":"failed"}') }).then(() => false, () => true));
check('Mailketing saying success is not', await sendReminderEmail(today, { env, fetcher: answering('{"status":"success"}') }).then(() => true, () => false));

const sent = {};
const run = (email, dm) => sendReminders([today, { ...tomorrow, discordId: null }], { sent, todayIso: TODAY, email, dm, save: () => {}, log: () => {} });
const works = async () => {};
const breaks = async () => { throw new Error('no'); };
const first = await run(breaks, works);
check('one channel is enough, and nobody reached is a failure', first.map(o => o.outcome).join() === 'sent,failed');
check('a second run sends only what failed', (await run(works, works)).map(o => o.outcome).join() === 'already_sent,sent');
check('the record is kept 30 days', Object.keys(forgetOldSent({ old: '2026-11-01', new: '2026-12-01' }, TODAY)).join() === 'new');

const long = reminderReport(Array.from({ length: 60 }, (_, i) => ({ ...tomorrow, orderId: i, outcome: 'sent', emailed: true, messaged: false })), { todayIso: TODAY, sending: true });
check('a long report is split to fit Discord', long.length > 1 && long.every(chunk => chunk.length <= 1800));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
process.exitCode = fail ? 1 : 0;
