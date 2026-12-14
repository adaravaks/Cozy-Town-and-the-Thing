'use strict';
/* Server for «Уютный городок... и Нечто» — one Yandex Cloud Function (Node.js 18 or newer, no dependencies).

   It does three things:
   1. VK payments. VK calls it before showing the purchase window (get_item) and after the player has paid
      (order_status_change). A paid order is written into the player's own VK storage, key "paid", so the game
      gives the item even if it was closed in the middle of paying.
   2. Players who allowed notifications. The game reports them here ("seen"), with a signed copy of its launch
      parameters; one small file per player goes into an Object Storage bucket.
   3. Once a day (a timer trigger) it reminds those who have not opened today's gift yet, one message at most a day.

   Settings (environment variables of the function):
     APP_ID            54963869
     VK_SECRET         the app's secure key ("Защищённый ключ" in the VK app settings)
     VK_SERVICE_TOKEN  the app's service token ("Сервисный ключ доступа")
     BUCKET            the Object Storage bucket for players who allowed notifications (optional: without it,
                       only payments work)
   The function's service account needs the storage.editor role on that bucket. */

const crypto = require('crypto');
const { APP_ID = '54963869', VK_SECRET = '', VK_SERVICE_TOKEN = '', BUCKET = '' } = process.env;
const VK_API = 'https://api.vk.com/method/', VK_V = '5.199';
const IMG = 'https://adaravaks.github.io/Cozy-Town-and-the-Thing/shop/';

// what the game sells: the price in VK votes and the name shown in the purchase window (48 characters at most)
const ITEMS = {
  starter: { price: 15, ru: 'Стартовый набор', en: 'Starter pack' },
  x2: { price: 39, ru: '×2 доход навсегда', en: '×2 income for good' },
  set_winter: { price: 15, ru: 'Зимнее оформление', en: 'Winter look' },
  set_autumn: { price: 15, ru: 'Осеннее оформление', en: 'Autumn look' },
  set_thing: { price: 25, ru: 'Ночь Нечто', en: 'Night of the Thing' },
  // a 1-vote item used once to check a real purchase end to end; the game no longer offers it (left here so the deployed function and this file match)
  test1: { price: 1, ru: 'Тестовая покупка', en: 'Test purchase' },
};
// the next building of the collection, b2..b11 (the TV tower is never sold: a new district is always earned by playing)
const NAMES = {
  ru: ['', 'Палатка', 'Хижина', 'Домик', 'Дом с садом', 'Пекарня', 'Таунхаус', 'Лавка', 'Многоэтажка', 'Ратуша', 'Офисный центр', 'Небоскрёб'],
  en: ['', 'Tent', 'Hut', 'Cottage', 'Garden house', 'Bakery', 'Townhouse', 'Corner shop', 'Apartments', 'Town hall', 'Office block', 'Skyscraper'],
};
for (let k = 2; k <= 11; k++) ITEMS['b' + k] = { price: k <= 5 ? 5 : k <= 8 ? 10 : k <= 10 ? 15 : 25, ru: 'Здание «' + NAMES.ru[k] + '»', en: NAMES.en[k] };

// the daily reminder, a different one each day (VK allows 254 characters)
const NOTE = {
  ru: ['Подарок дня уже ждёт тебя в городке', 'Пока тебя не было, город копил монеты. Загляни их забрать!', 'Жители оставили новые заказы. Звёздочки ждут!', 'Под городом что-то шевелится… Загляни, всё ли в порядке'],
  en: ['Your daily gift is waiting in the town', 'While you were away, the town kept earning. Come and collect!', 'The townsfolk have new orders. Stars are waiting!', 'Something stirs beneath the town… Come and check on it'],
};

const json = (code, obj, extra) => ({ statusCode: code, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra || {}), body: JSON.stringify(obj) });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const err = (code, msg, critical) => ({ error: { error_code: code, error_msg: msg, critical } });
const moscowDay = () => Math.floor((Date.now() + 3 * 3600e3) / 864e5);

/* ---------- VK API with the service token ---------- */
async function vk(method, params) {
  const body = new URLSearchParams(Object.assign({}, params, { access_token: VK_SERVICE_TOKEN, v: VK_V }));
  const r = await fetch(VK_API + method, { method: 'POST', body });
  const d = await r.json();
  if (d.error) throw new Error(method + ': ' + d.error.error_code + ' ' + d.error.error_msg);
  return d.response;
}

/* ---------- 1. payments ---------- */
// sig: md5 of all parameters but sig, sorted by name, as name=value with no separators, then the secure key
function paySig(p) {
  const s = Object.keys(p).filter(k => k !== 'sig').sort().map(k => k + '=' + p[k]).join('');
  return crypto.createHash('md5').update(s + VK_SECRET, 'utf8').digest('hex');
}

// the player's list of orders in their VK storage: [{o: order id, i: item, r: 1 if refunded}], newest last
async function writeOrder(user, order, item, refund) {
  const got = await vk('storage.get', { key: 'paid', user_id: user });
  const raw = Array.isArray(got) ? ((got.find(x => x.key === 'paid') || {}).value || '') : (typeof got === 'string' ? got : '');
  let list = []; try { list = JSON.parse(raw || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  const o = String(order), e = list.find(x => x && String(x.o) === o);
  if (e && (!refund || e.r)) return; // already written: VK may send the same notice again
  if (e) e.r = 1; else list.push(refund ? { o, i: item, r: 1 } : { o, i: item });
  await vk('storage.set', { key: 'paid', value: JSON.stringify(list.slice(-60)), user_id: user });
}

async function payment(p) {
  if (!VK_SECRET || paySig(p) !== p.sig) return err(10, 'Signature mismatch', true);
  if (String(p.app_id) !== String(APP_ID)) return err(11, 'Wrong app', true);
  const type = String(p.notification_type || '').replace(/_test$/, '');
  const it = ITEMS[p.item];
  if (type === 'get_item') {
    if (!it) return err(20, 'No such item', true);
    const en = !/^(ru|uk|be)/.test(p.lang || 'ru');
    return { response: { item_id: p.item, title: en ? it.en : it.ru, photo_url: IMG + p.item + '.png', price: it.price, expiration: 3600 } };
  }
  if (type === 'order_status_change') {
    const user = p.receiver_id || p.user_id;
    if (p.status === 'chargeable') {
      if (!it) return err(20, 'No such item', true);
      try { await writeOrder(user, p.order_id, p.item, false); } catch (e) { console.error(e.message); return err(2, 'Temporary error, try again', false); }
      return { response: { order_id: Number(p.order_id), app_order_id: Number(p.order_id) } };
    }
    if (p.status === 'refunded') {
      try { await writeOrder(user, p.order_id, p.item, true); } catch (e) { console.error(e.message); return err(2, 'Temporary error, try again', false); }
      return { response: { order_id: Number(p.order_id), app_order_id: Number(p.order_id) } };
    }
    return err(11, 'Unknown status', true);
  }
  return err(11, 'Unknown notification', true);
}

/* ---------- 2. players who allowed notifications ---------- */
// the launch parameters are signed by VK: HMAC-SHA256 of the sorted vk_* parameters, base64url without padding
function launchUser(query) {
  const q = new URLSearchParams(String(query || '').replace(/^\?/, ''));
  const vkp = [...q.entries()].filter(([k]) => k.startsWith('vk_')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const str = vkp.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const want = crypto.createHmac('sha256', VK_SECRET).update(str).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sign = q.get('sign') || '';
  if (!VK_SECRET || want.length !== sign.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sign))) return null;
  if (String(q.get('vk_app_id')) !== String(APP_ID)) return null;
  const id = q.get('vk_user_id');
  return /^\d{1,15}$/.test(id || '') ? { id, lang: /^(ru|uk|ua|be|kk|kz)/.test(q.get('vk_language') || 'ru') ? 'ru' : 'en' } : null;
}

const S3 = 'https://storage.yandexcloud.net/';
async function s3(ctx, method, key, obj) {
  const r = await fetch(S3 + BUCKET + '/' + key, { method, headers: Object.assign({ Authorization: 'Bearer ' + ctx.token.access_token }, obj ? { 'Content-Type': 'application/json' } : {}), body: obj ? JSON.stringify(obj) : undefined });
  if ((method === 'GET' || method === 'DELETE') && r.status === 404) return null;
  if (!r.ok) throw new Error('storage ' + method + ' ' + r.status);
  return method === 'GET' ? r.json() : null;
}
async function s3list(ctx, prefix) {
  const keys = []; let token = '';
  do {
    const r = await fetch(S3 + BUCKET + '?list-type=2&prefix=' + encodeURIComponent(prefix) + (token ? '&continuation-token=' + encodeURIComponent(token) : ''), { headers: { Authorization: 'Bearer ' + ctx.token.access_token } });
    if (!r.ok) throw new Error('storage list ' + r.status);
    const x = await r.text();
    for (const m of x.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(m[1]);
    const t = x.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/); token = t ? t[1] : '';
  } while (token);
  return keys;
}

// the game says: this player is here, wants (or no longer wants) reminders, and took the daily gift on day d
async function seen(m, ctx) {
  if (!BUCKET || !ctx.token) return { ok: false };
  const u = launchUser(m.q); if (!u) return { ok: false };
  const key = 'u/' + u.id + '.json', old = (await s3(ctx, 'GET', key)) || {};
  const rec = { n: m.n ? 1 : 0, d: Math.max(0, Math.min(1e7, Math.round(+m.d) || 0)), s: Date.now(), g: u.lang, l: old.l || 0 };
  if (!rec.n) { if (old.s) await s3(ctx, 'DELETE', key); return { ok: true }; } // reminders turned off: nothing is kept
  await s3(ctx, 'PUT', key, rec);
  return { ok: true };
}

/* ---------- 3. the daily reminder ---------- */
async function daily(ctx) {
  if (!BUCKET || !ctx.token || !VK_SERVICE_TOKEN) return { sent: 0 };
  const today = moscowDay(), now = Date.now(), due = { ru: [], en: [] }, recs = {};
  for (const key of await s3list(ctx, 'u/')) {
    const r = await s3(ctx, 'GET', key).catch(() => null); if (!r || !r.n) continue;
    const id = key.slice(2, -5);
    // not today's gift yet, last here between 6 hours and 14 days ago, and nothing sent today
    if (r.d < today && now - r.s > 6 * 3600e3 && now - r.s < 14 * 864e5 && (r.l || 0) < today) { due[r.g === 'en' ? 'en' : 'ru'].push(id); recs[id] = [key, r]; }
  }
  let sent = 0;
  for (const lang of ['ru', 'en']) {
    const ids = due[lang], text = NOTE[lang][today % NOTE[lang].length];
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      try {
        const res = await vk('notifications.sendMessage', { user_ids: part.join(','), message: text, random_id: today * 10 + (lang === 'en' ? 1 : 0) });
        for (const x of Array.isArray(res) ? res : []) {
          const rec = recs[String(x.user_id)]; if (!rec) continue;
          if (x.status) { sent++; rec[1].l = today; await s3(ctx, 'PUT', rec[0], rec[1]).catch(() => {}); }
          else if (x.error && x.error.code === 1) { rec[1].n = 0; await s3(ctx, 'PUT', rec[0], rec[1]).catch(() => {}); } // turned off in VK
        }
      } catch (e) { console.error(e.message); }
    }
  }
  console.log('daily reminders sent:', sent);
  return { sent };
}

/* ---------- entry point ---------- */
module.exports.handler = async (event, context) => {
  if (event && Array.isArray(event.messages)) return daily(context); // the timer trigger
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : String(event.body || '');
  if (/(^|&)notification_type=/.test(body)) { // VK payments: a form, not JSON
    const p = Object.fromEntries(new URLSearchParams(body));
    return json(200, await payment(p).catch(e => { console.error(e); return err(1, 'Server error', false); }));
  }
  let m = null; try { m = JSON.parse(body); } catch (e) { m = null; }
  if (m && m.a === 'seen') return json(200, await seen(m, context).catch(e => { console.error(e.message); return { ok: false }; }), CORS);
  return json(404, { ok: false }, CORS);
};

// for the local tests
module.exports._t = { paySig, launchUser, payment, writeOrder, ITEMS };
