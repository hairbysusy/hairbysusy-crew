// Texts to the On-Call Team through Sent (sent.dm), from the number of the "Hairbysusy" sender
// profile (a US 10DLC number, registered with the carriers for job availability texts).
//
// Who can be texted: approved crew who ticked the texting consent box on the sign-up form, have a
// US or Canadian mobile number, and haven't replied STOP. Everyone else is emailed or texted by
// hand from the team app, as before.
//
// Texts are sent only from the team app's server (team-api, /api/team/text), never from a browser,
// and only with Sent templates approved for this profile. Replies come back through
// netlify/functions/sent-webhook.mjs.
//
// Netlify environment variables (secrets: paste them in Netlify yourself):
//   SENT_API_KEY         the Hairbysusy profile's own API key, made in the Sent dashboard with that
//                        profile selected, so it can only act for that profile. Secret.
//   SENT_WEBHOOK_SECRET  the signing secret Sent shows for the webhook (starts with whsec_). Secret.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './config.mjs';

// Ids, not secrets. SENT_PROFILE_ID is the profile SENT_API_KEY belongs to (the key picks it).
export const SENT_PROFILE_ID = '155226a2-60e3-43ff-a9e8-1ebe6ce0c1e6';
export const TEMPLATES = {
  offer: '182d6ffe-146e-45ba-bbd6-aa2a9ee0d143', // HBS job offer
  booked: '80c1bf7b-82a2-4a92-847b-a646b6d2e5c1', // HBS booked
  filled: '07de8d2d-1674-4d64-a8e2-a3c865eb1064', // HBS job filled
  cancelled: '8d616b16-c2db-461b-b48a-042b756c129e', // HBS job cancelled
  application: '5fda2b27-2c9b-427f-b6e5-5c8b0af0b716', // HBS new application (to Susy and Victor)
  welcome: 'f0be3600-f0a5-493b-9bd7-59c59410216e', // HBS approved: the welcome, which is also the opt-in confirmation
  details: 'b2e9fa01-1018-420a-98b0-93c04c716fa7', // HBS job details: the address and brief, to the booked person only
  reminder: '700334fe-d63a-4443-83f8-98a3bcaad43f', // HBS reminder: the day before the job, reply YES to confirm
};

// On since Dec 24, 2026: the carriers approved the registration and Sent gave the profile its number.
// Switching it off again is a one-line change here, published like any other.
export const TEXTS_ON = true;

export const textsReady = () => TEXTS_ON && Boolean(env('SENT_API_KEY'));

const SENT_URL = 'https://api.sent.dm/v3/messages';
export const MAX_PER_REQUEST = 30; // the team app sends bigger lists in parts, so each request finishes well within the function's time limit

/* ---------------- who can be texted ---------------- */

// A US or Canadian number in +1 form, or '' (the profile's number texts only those).
export function usNumber(phone) {
  let d = String(phone || '').replace(/[^\d+]/g, '');
  const plus = d.startsWith('+');
  d = d.replace(/\+/g, '');
  if (!plus && d.length === 10) d = '1' + d;
  return /^1[2-9]\d{2}[2-9]\d{6}$/.test(d) ? '+' + d : '';
}

// Why someone can't be texted, or '' if they can.
export function whyNotTextable(p) {
  if (!p) return 'not_on_crew';
  if (p.sample) return 'example';
  if (p.status !== 'approved') return 'not_approved';
  if (p.sms_consent !== true) return 'no_consent';
  if (p.sms_opt_out === true) return 'replied_stop';
  if (!usNumber(p.phone)) return 'no_us_number';
  return '';
}

/* ---------------- what the texts say ---------------- */

const cityKey = (c) => String(c || '').trim().toLowerCase().replace(/\s+/g, ' ')
  .replace(/^nyc$|^new york city$|^brooklyn$|^manhattan$/, 'new york').replace(/^la$/, 'los angeles');
export function cityName(c) {
  const k = cityKey(c);
  if (!k) return 'your area';
  return k.replace(/(^|[\s\-,.'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
    .replace(/\bDc\b/, 'DC').replace(/\bUk\b/, 'UK').replace(/\bUsa\b/, 'USA');
}

export const hasDate = (job) => /^\d{4}-\d{2}-\d{2}$/.test(String((job && job.date) || ''));

// "Sat, Dec 13 at 9:00 AM" from the job's own date and call time (local to the job).
export function whenOf(job) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(job.date || ''));
  let out = 'a date Susy will confirm';
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
    out = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(job.time || ''));
  if (t && +t[1] < 24 && +t[2] < 60) {
    const h = +t[1];
    out += ' at ' + (((h + 11) % 12) + 1) + ':' + t[2] + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  return out;
}

// One line of plain text for a template value: no control characters, and phone-keyboard quotes and
// dashes made plain, so a text stays in the standard character set and costs one part, not two.
const plain = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-')
  .replace(/\s+/g, ' ').trim().slice(0, max);
export const firstName = (n) => plain(n, 60).split(' ')[0] || 'there';

export function offerParams(job, person) {
  let details = plain(job.details, 120);
  if (details && !/[.!?]$/.test(details)) details += '.';
  return { name: firstName(person.name), city: cityName(job.city), when: whenOf(job), details: details || 'Details on the call.' };
}
export const noticeParams = (job, person) => ({ name: firstName(person.name), city: cityName(job.city), when: whenOf(job) });
export const welcomeParams = (person) => ({ name: firstName(person.name) });
// The address and brief go only to the person booked. Without a brief, Susy gives it on the call.
export function detailsParams(job, person) {
  const address = plain(job.address, 120).replace(/[\s.,;:]+$/, '');
  let brief = plain(job.brief, 160);
  if (brief && !/[.!?]$/.test(brief)) brief += '.';
  return { name: firstName(person.name), when: whenOf(job), address, brief: brief || 'Susy will call you with the brief.' };
}

/* ---------------- sending ---------------- */

// Sends one template text to one number as the Hairbysusy profile (the profile's own key sends
// from its number, with its templates). Never throws: answers
// { ok: true, id } or { ok: false, why }. The idempotency key keeps a retried request from
// texting the same person twice.
export async function sendText({ to, template, parameters, key }) {
  const apiKey = env('SENT_API_KEY');
  if (!apiKey) return { ok: false, why: 'texts_off' };
  let res;
  try {
    res = await fetch(SENT_URL, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ to: [to], template: { id: template, parameters }, channel: ['sms'] }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return { ok: false, why: 'sent_unreachable' };
  }
  let body = {};
  try { body = await res.json(); } catch { body = {}; }
  if (!res.ok || body.success === false) {
    const code = (body.error && (body.error.code || body.error.type)) || 'http_' + res.status;
    console.error('texts: Sent refused', res.status, String(code).slice(0, 80));
    return { ok: false, why: 'sent_' + String(code).toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40) };
  }
  const r = ((body.data && body.data.recipients) || [])[0] || {};
  return { ok: true, id: String(r.message_id || '') };
}

// Runs sendText over many people, a few at a time, so a whole crew goes out within seconds.
export async function sendAll(items, limit = 8) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await sendText(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/* ---------------- replies ---------------- */

const YES = new Set(['yes', 'y', 'yeah', 'yea', 'yep', 'yup', 'ya', 'yas', 'sure', 'available', 'im available', 'i am available', 'count me in', 'im in', 'i can', 'yes please']);
const NO = new Set(['no', 'n', 'nope', 'nah', 'not available', 'unavailable', 'im not available', 'i am not available', 'cant', 'i cant', 'cannot', 'i cannot', 'pass', 'no thanks', 'no thank you', 'not this time', 'sorry no', 'no sorry']);
// Words Sent and the carriers answer themselves (opt out, opt in, help): never a job answer.
const KEYWORDS = new Set(['stop', 'stopall', 'end', 'cancel', 'unsubscribe', 'quit', 'revoke', 'optout', 'opt out', 'start', 'unstop', 'subscribe', 'join', 'optin', 'help', 'info']);

// 'yes', 'no', 'keyword', or '' when a person has to read it.
export function readReply(text) {
  const t = String(text || '').toLowerCase().normalize('NFKD').replace(/[’']/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (KEYWORDS.has(t)) return 'keyword';
  if (YES.has(t)) return 'yes';
  if (NO.has(t)) return 'no';
  // "Yes I'm free", "yes!! see you then": a short answer that starts with a clear yes or no.
  const words = t.split(' ');
  if (words.length <= 6) {
    if (['yes', 'yeah', 'yep', 'yup', 'available'].includes(words[0])) return 'yes';
    if (['no', 'nope', 'nah'].includes(words[0]) && !/^no (problem|worries|doubt)/.test(t)) return 'no';
  }
  return '';
}

// The job a text is about: of the jobs still coming up, the one this person was most recently
// asked about, preferring jobs they were asked about by text. Answers { job, at } or null.
// (Jobs where they're booked count too, so a booked person's text still lands on their job.)
export function jobForReply(jobs, pid, today) {
  let best = null, bestRank = '';
  for (const j of jobs) {
    const d = j.doc || {};
    const x = (d.people || {})[pid];
    if (!x || !['asked', 'yes', 'no', 'booked'].includes(x.state)) continue;
    if (d.status === 'cancelled' || d.sample) continue;
    if (d.status === 'filled' && x.state !== 'booked') continue;
    if (!d.date || d.date < today) continue;
    const at = String([x.asked_at, x.confirmed_at, x.details_sent_at, x.reminded_at].filter(Boolean).map(String).sort().pop() || d.sent_at || '');
    const rank = (x.via === 'text' ? '1' : '0') + at;
    if (!best || rank > bestRank) { best = { job: j, at }; bestRank = rank; }
  }
  return best;
}

/* ---------------- webhook signatures (Standard Webhooks, as Sent signs them) ---------------- */

// True when the request really came from Sent: HMAC-SHA256 of "id.timestamp.body" with the
// webhook's secret, sent within the last 5 minutes.
export function signedBySent(headers, rawBody, secret, now = Date.now()) {
  const get = (n) => headers.get(n) || headers.get('x-' + n) || '';
  const id = get('webhook-id'), ts = get('webhook-timestamp'), sigs = get('webhook-signature');
  if (!secret || !id || !/^\d{9,11}$/.test(ts) || !sigs || id.length > 200 || sigs.length > 2000) return false;
  if (Math.abs(now / 1000 - Number(ts)) > 300) return false;
  let key;
  try { key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64'); } catch { return false; }
  if (!key.length) return false;
  const want = createHmac('sha256', key).update(id + '.' + ts + '.' + rawBody).digest();
  for (const part of sigs.split(' ')) {
    const [version, value] = part.split(',');
    if (version !== 'v1' || !value) continue;
    let got;
    try { got = Buffer.from(value, 'base64'); } catch { continue; }
    if (got.length === want.length && timingSafeEqual(got, want)) return true;
  }
  return false;
}
