const PAGE_LIMIT = 60;
const ATTEMPTS = 4;
const TIMEOUT_MS = 30000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

const isoSeconds = unix => (unix ? new Date(unix * 1000).toISOString().slice(0, 19) : null);
const wibDay = unix => new Date(unix * 1000 + WIB_OFFSET_MS).toISOString().slice(0, 10);
const lower = value => String(value || '').trim().toLowerCase();
const meta = entries => Object.entries(entries).filter(([, value]) => value).map(([key, value]) => ({ key, value: String(value) }));

export function toOrder(row) {
  return {
    id: row.id,
    status: row.status,
    total: String(row.amount),
    billing: { email: row.email, first_name: row.name },
    line_items: [{ name: row.product, quantity: 1, subtotal: String(row.amount) }],
    date_created_gmt: isoSeconds(row.created_at),
    date_paid_gmt: isoSeconds(row.paid_at),
    linked_discord: row.linked_discord_id ? { id: row.linked_discord_id, name: row.linked_discord_name } : null,
    meta_data: meta({
      expiry_date: row.expires_on,
      is_old: row.is_old ? 'True' : '',
      activation_uuid: row.activation_code,
      activation_used: row.activated_at ? '1' : '',
      discord_id: row.discord_id,
      discord_username: row.discord_name,
      discord_role_removed_at: isoSeconds(row.role_removed_at),
    }),
  };
}

export function academyOrders(members, rows, todayIso) {
  const discordByEmail = new Map(rows.filter(row => row.discord_id).map(row => [lower(row.email), row.discord_id]));
  return members.flatMap(member => {
    const discordId = member.discord_id || discordByEmail.get(lower(member.email));
    const endsOn = member.lifetime ? '' : member.ends_at ? wibDay(member.ends_at) : todayIso;
    if (!member.active || !discordId || (endsOn && endsOn <= todayIso)) return [];
    return [{
      id: `LMS-${discordId}`,
      status: 'completed',
      total: '0',
      billing: { email: member.email, first_name: member.name },
      line_items: [{ name: member.plan_name, quantity: 1, subtotal: '0' }],
      date_created_gmt: isoSeconds(member.since),
      meta_data: meta({ expiry_date: endsOn, activation_used: '1', discord_id: discordId, discord_username: member.discord_name }),
    }];
  });
}

export class AcademyStore {
  constructor({ url = process.env.ACADEMY_URL || 'https://learn.cryptoteknikal.id', token = process.env.ACADEMY_BOT_TOKEN, fetcher = fetch, wait = ms => new Promise(done => setTimeout(done, ms)), now = Date.now } = {}) {
    Object.assign(this, { url: url.replace(/\/$/, ''), token, fetcher, wait, now });
  }

  async request(path, body) {
    for (let attempt = 1; ; attempt++) {
      let failure;
      try {
        const response = await this.fetcher(`${this.url}/api/bot/${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { Authorization: `Bearer ${this.token}`, 'User-Agent': 'cta-discord-bot', ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) return await response.json();
        failure = new Error(`Academy answered ${response.status} to ${path}`);
        failure.status = response.status;
      } catch (error) {
        failure = error;
      }
      const transient = !failure.status || failure.status === 429 || failure.status >= 500;
      if (!transient || attempt >= ATTEMPTS) throw failure;
      await this.wait(2000 * attempt);
    }
  }

  async list(path, key, query = {}) {
    const found = [];
    for (let page = 0; page < PAGE_LIMIT; page++) {
      const answer = await this.request(`${path}?${new URLSearchParams({ ...query, offset: found.length })}`);
      found.push(...answer[key]);
      if (!answer.more || !answer[key].length) return found;
    }
    throw new Error(`Academy listed more than ${PAGE_LIMIT} pages of ${path}`);
  }

  todayIso() {
    return wibDay(this.now() / 1000);
  }

  async withMembers(rows) {
    const members = await this.list('members', 'members');
    return [...rows.map(toOrder), ...academyOrders(members, rows, this.todayIso())];
  }

  async getAllOrders(status = 'completed') {
    const rows = await this.list('store-orders', 'orders', { status });
    return status === 'completed' ? this.withMembers(rows) : rows.map(toOrder);
  }

  async getAllOrdersAnyStatus() {
    return this.withMembers(await this.list('store-orders', 'orders'));
  }

  async openOrders() {
    return (await this.list('store-orders', 'orders', { status: 'completed' })).filter(row => !row.is_old);
  }

  async findOrderByUUID(uuid) {
    const row = (await this.openOrders()).find(each => each.activation_code && each.activation_code === `${uuid}`);
    return row && !row.discord_id && !row.activated_at ? { orderId: row.id, order: toOrder(row) } : null;
  }

  async findActiveOrderByDiscordId(discordId) {
    const orders = await this.getAllOrders('completed');
    const mine = orders.filter(order => order.meta_data.some(m => m.key === 'discord_id' && m.value === `${discordId}`));
    const endOf = order => order.meta_data.find(m => m.key === 'expiry_date')?.value || '9999-12-31';
    return mine.sort((a, b) => endOf(b).localeCompare(endOf(a)))[0] || null;
  }

  async findLinkedOrders() {
    const today = this.todayIso();
    return (await this.openOrders())
      .filter(row => row.linked_discord_id && !row.discord_id && !(row.expires_on && row.expires_on <= today))
      .map(toOrder);
  }

  async unrenewedOrders() {
    const [rows, members] = await Promise.all([this.openOrders(), this.list('members', 'members')]);
    const renewed = row => members.some(member => member.active
      && (lower(member.email) === lower(row.email) || (member.discord_id && member.discord_id === row.discord_id))
      && (member.lifetime || wibDay(member.ends_at) > row.expires_on));
    return rows.filter(row => !row.expires_on || !renewed(row)).map(toOrder);
  }

  async activateOrder(orderId, { id, tag }) {
    return this.request(`store-orders/${orderId}/activate`, { discord_id: id, discord_name: tag });
  }

  async markOrderFinished(orderId) {
    return this.request(`store-orders/${orderId}/finish`, {});
  }
}
