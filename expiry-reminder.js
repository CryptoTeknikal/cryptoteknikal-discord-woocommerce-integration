import { addDaysIso, isOldOrder, normalizeExpiry } from './expiry-plan.js';

export const REMINDER_DAYS = [7, 3, 2, 1, 0];
export const RENEWAL_CODE = 'DISKON10';
const RENEWAL_PERCENT = 10;
const SITE = 'https://learn.cryptoteknikal.id';
const RENEW_URL = `${SITE}/dashboard/membership?code=${RENEWAL_CODE}`;
const FORGOT_URL = `${SITE}/forgot-password`;
const KEEP_SENT_DAYS = 30;
const MAIL_URL = 'https://api.mailketing.co.id/api/v1/send';
const MAIL_TIMEOUT_MS = 30000;

const metaOf = (order, key) => (order.meta_data || []).find(m => m.key === key)?.value;
const emailOf = order => String(order.billing?.email || '').trim().toLowerCase();
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function planLabel(productName) {
  const name = String(productName || '').toLowerCase();
  if (name.includes('3 bulan')) return '3 Bulan';
  if (name.includes('1 tahun') || name.includes('12 bulan')) return '12 Bulan';
  return null;
}

export const whenLabel = days => ({ 0: 'hari ini', 1: 'besok' }[days] ?? `${days} hari lagi`);

export const longDate = iso => new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));

export function planReminders(orders, todayIso) {
  const daysByExpiry = new Map(REMINDER_DAYS.map(days => [addDaysIso(todayIso, days), days]));
  const running = orders.filter(o => o.status === 'completed' && !isOldOrder(o));
  const endOf = o => normalizeExpiry(metaOf(o, 'expiry_date'));
  const samePerson = (a, b) => (emailOf(a) && emailOf(a) === emailOf(b)) || (metaOf(a, 'discord_id') && metaOf(a, 'discord_id') === metaOf(b, 'discord_id'));
  const outlasts = (other, expiry) => endOf(other) === null || (endOf(other) !== 'INVALID' && endOf(other) > expiry);

  return running.flatMap(order => {
    const expiry = endOf(order);
    const plan = planLabel(order.line_items?.[0]?.name);
    if (!daysByExpiry.has(expiry) || !plan) return [];
    if (running.some(other => other !== order && samePerson(other, order) && outlasts(other, expiry))) return [];
    const days = daysByExpiry.get(expiry);
    return [{ key: `${order.id}:${expiry}:${days}`, orderId: order.id, days, expiry, plan, name: order.billing?.first_name || 'Member', email: emailOf(order), discordId: metaOf(order, 'discord_id') || null }];
  }).sort((a, b) => a.days - b.days || a.orderId - b.orderId);
}

function reminderText({ days, expiry, plan }) {
  return {
    ending: `Membership ${plan} Crypto Teknikal Academy kamu berakhir ${whenLabel(days)}, ${longDate(expiry)}${days === 0 ? ' pukul 12.00 WIB' : ''}.`,
    offer: `Perpanjang di website baru kami dan pakai kode ${RENEWAL_CODE} untuk diskon ${RENEWAL_PERCENT}%. Masukkan kodenya sebelum checkout.`,
    loss: 'Setelah berakhir, akses kelas dan role Member di Discord ikut berhenti.',
  };
}

export function reminderDm(reminder) {
  const { ending, offer, loss } = reminderText(reminder);
  return [
    `Halo ${reminder.name},`,
    ending,
    offer.replace(RENEWAL_CODE, `**${RENEWAL_CODE}**`),
    `Perpanjang di sini: ${RENEW_URL}`,
    loss,
    `Masuk dengan email ${reminder.email}. Lupa password? Buat yang baru di ${FORGOT_URL}`,
  ].join('\n\n');
}

export const reminderSubject = ({ days }) => `Membership Crypto Teknikal kamu berakhir ${whenLabel(days)}`;

export function reminderHtml(reminder) {
  const { ending, offer, loss } = reminderText(reminder);
  const paragraph = html => `<p style="margin:0 0 14px">${html}</p>`;
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;background:#08060d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f5eff9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#08060d" style="background:#08060d;background-image:linear-gradient(#08060d,#08060d);padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#130d1c" style="max-width:520px;background:#130d1c;background-image:linear-gradient(#130d1c,#130d1c);border:1px solid #271b34;border-radius:18px">
<tr><td style="padding:22px 22px 4px"><img src="${SITE}/email/ct-academy-dark.png" width="176" height="52" alt="Crypto Teknikal Academy" style="display:block;border:0;width:176px;height:52px"></td></tr>
<tr><td style="padding:8px 28px 28px;font-size:16px;line-height:1.6;color:#ded5e9">
<h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#f5eff9">Membership kamu berakhir ${whenLabel(reminder.days)}</h1>
${paragraph(`Halo ${escapeHtml(reminder.name)},`)}
${paragraph(ending)}
${paragraph(offer.replace(RENEWAL_CODE, `<strong style="color:#f5eff9;font-family:Menlo,Consolas,monospace">${RENEWAL_CODE}</strong>`))}
<p style="margin:22px 0"><a href="${RENEW_URL}" style="display:inline-block;background:#d400d4;background-image:linear-gradient(135deg,#ff00ff,#a300cf);color:#ffffff;text-decoration:none;font-weight:600;padding:13px 24px;border-radius:12px">Perpanjang sekarang</a></p>
${paragraph(loss)}
<p style="margin:0 0 10px;font-size:13px;color:#a094b0">Masuk dengan email ini. Lupa password? Buat yang baru di <a href="${FORGOT_URL}" style="color:#ff5cff">${FORGOT_URL}</a></p>
</td></tr></table>
<p style="font-size:12px;color:#a094b0;margin:18px 0 0">Crypto Teknikal Academy, tanya@cryptoteknikal.id</p>
</td></tr></table></body></html>`;
}

export async function sendReminderEmail(reminder, { env = process.env, fetcher = fetch } = {}) {
  const response = await fetcher(MAIL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      from_name: env.MAIL_FROM_NAME,
      from_email: env.MAIL_FROM_EMAIL,
      recipient: reminder.email,
      subject: reminderSubject(reminder),
      content: reminderHtml(reminder),
      api_token: env.MAIL_API_TOKEN,
    }).toString(),
    signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
  });
  const answer = await response.text();
  if (!response.ok || !answer.toLowerCase().includes('success')) throw new Error(`Mailketing answered ${response.status}: ${answer.slice(0, 200)}`);
}

export const forgetOldSent = (sent, todayIso) => Object.fromEntries(Object.entries(sent).filter(([, day]) => day >= addDaysIso(todayIso, -KEEP_SENT_DAYS)));

export async function sendReminders(reminders, { sent, todayIso, email, dm, save, log }) {
  const outcomes = [];
  for (const reminder of reminders) {
    if (sent[reminder.key]) {
      outcomes.push({ ...reminder, outcome: 'already_sent' });
      continue;
    }
    const attempt = async (channel, send) => {
      try {
        await send(reminder);
        return true;
      } catch (error) {
        log('ERROR', `Expiry reminder ${channel} failed`, { orderId: reminder.orderId, error: error.message });
        return false;
      }
    };
    const emailed = Boolean(reminder.email) && await attempt('email', email);
    const messaged = Boolean(reminder.discordId) && await attempt('DM', dm);
    if (emailed || messaged) {
      sent[reminder.key] = todayIso;
      save(sent);
    }
    outcomes.push({ ...reminder, emailed, messaged, outcome: emailed || messaged ? 'sent' : 'failed' });
  }
  return outcomes;
}

export function reminderReport(outcomes, { todayIso, sending }) {
  if (!outcomes.length) return [`🟢 **Expiry Reminder** (${todayIso})\nNo memberships ending in ${REMINDER_DAYS.join(', ')} days`];
  const how = o => {
    if (o.outcome === 'already_sent') return 'reminded already';
    if (!sending) return 'not sent, reminders are off';
    return `email ${o.emailed ? '✅' : '❌'}, DM ${o.discordId ? (o.messaged ? '✅' : '❌') : 'no Discord'}`;
  };
  const chunks = [`⏳ **Expiry Reminder** (${todayIso})`];
  for (const o of outcomes) {
    const line = `\n• H-${o.days} | Order #${o.orderId} | ${o.plan} | ends ${o.expiry} | ${how(o)}`;
    if ((chunks.at(-1) + line).length > 1800) chunks.push(line.trimStart());
    else chunks[chunks.length - 1] += line;
  }
  return chunks;
}
