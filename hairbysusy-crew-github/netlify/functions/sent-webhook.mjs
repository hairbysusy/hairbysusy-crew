// Texts back from the On-Call Team, delivered by Sent: POST https://team.hairbysusy.com/api/sent/webhook
//
// Sent calls this when someone texts the Hairbysusy number, when someone replies STOP or START,
// and when a text couldn't be delivered. Every call is signed with the webhook's secret; an
// unsigned, altered or old call is refused.
//
// A text is matched to the crew member by phone number, then to the job they were most recently
// asked about. YES or NO (and the usual ways of saying them) sets their answer on that job;
// anything else is saved on the job as their reply, for Susy to read. A booked person's answer
// never changes: Susy sees their text on the job and calls them.
//
// Netlify environment variables: SENT_WEBHOOK_SECRET (the webhook's signing secret from the Sent
// dashboard, starts with whsec_. Secret: paste it in Netlify yourself) and WIX_API_KEY.
//
// Answers 200 once a call is handled or safely ignored, and 500 when saving failed, so Sent
// delivers it again. Each text is saved once, however many times it arrives.

import { wixReady, listRecords, writeRecord, logActivity } from '../lib/team/wix.mjs';
import { env, teamHost } from '../lib/team/config.mjs';
import { checkSize } from '../lib/team/validate.mjs';
import { signedBySent, usNumber, readReply, jobForReply } from '../lib/team/texts.mjs';

const MAX_BODY = 64 * 1024;
const WHO = 'texts (Sent)'; // the author shown on records and in the activity log

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const ending = (n) => 'number ending ' + String(n || '').replace(/\D/g, '').slice(-4);
const isoOr = (v, fallback) => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : fallback; };
// Jobs are dated in their own city; a day's grace keeps tonight's job matched in every time zone.
const graceDay = () => new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const log = (action, target, detail) => logActivity(WHO, action, target, detail).catch(() => {});

// When a whole crew answers at once, their answers all land on the same job: keep trying a little longer than usual.
async function save(colKey, id, makeDoc) {
  for (let round = 0; ; round++) {
    try { return await writeRecord(colKey, id, makeDoc, WHO); }
    catch (e) {
      if (e && e.code === 'not_found') return null; // deleted in the meantime
      if (e && e.code === 'busy' && round < 3) { await new Promise((r) => setTimeout(r, 200 + Math.random() * 800)); continue; }
      throw e;
    }
  }
}

const crewWith = (crew, number) => crew.filter((r) => !r.doc.sample && usNumber(r.doc.phone) === number);

/* ---------------- a text from someone ---------------- */

async function onText(p) {
  const id = clean(p.message_id, 100);
  const from = usNumber(p.inbound_number);
  const text = clean(p.text, 480);
  if (!id || !from) return 'ignored';
  const kind = readReply(text);
  if (kind === 'keyword') return 'keyword'; // STOP, START, HELP: Sent answers those, and opt-outs arrive as their own event
  const at = isoOr(p.received_at, new Date().toISOString());

  const [crew, jobs] = await Promise.all([listRecords('crew'), listRecords('jobs')]);
  const who = crewWith(crew, from);
  if (!who.length) { await log('text from a number not on the crew', ending(from), ''); return 'unknown'; }

  let best = null;
  for (const c of who) {
    const m = jobForReply(jobs, c.id, graceDay());
    if (m && (!best || m.at > best.at)) best = { ...m, pid: c.id };
  }

  if (!best) {
    // Not about a job: keep it on their crew record so it isn't lost.
    for (const c of who) {
      await save('crew', c.id, (cur) => {
        if (!cur) return null;
        if (cur.last_text_id === id || (cur.last_text_at && cur.last_text_at > at)) return cur;
        return checkSize({ ...cur, last_text: text, last_text_at: at, last_text_id: id });
      });
    }
    await log('text, not about an open job', 'crew/' + who[0].id, text.slice(0, 200));
    return 'no_job';
  }

  const { job, pid } = best;
  let outcome = 'saved';
  const saved = await save('jobs', job.id, (cur) => {
    if (!cur) return null;
    const x = (cur.people || {})[pid];
    if (!x) { outcome = 'gone'; return cur; }
    if (x.reply_id === id) { outcome = 'duplicate'; return cur; } // Sent delivered it again
    if (x.reply_at && x.reply_at > at) { outcome = 'older'; return cur; } // an earlier text arriving late
    const y = { ...x, reply: text, reply_id: id, reply_at: at, replied_at: at, reply_via: 'text' };
    if ((kind === 'yes' || kind === 'no') && ['asked', 'yes', 'no'].includes(x.state)) { y.state = kind; outcome = kind; }
    // Booked, reminded the day before: YES means still on, NO needs a call. A text never unbooks anyone.
    if ((kind === 'yes' || kind === 'no') && x.state === 'booked' && x.reminded_at && at >= x.reminded_at && !x.reconfirmed_at && !x.reminder_no_at) {
      if (kind === 'yes') { y.reconfirmed_at = at; outcome = 'still_on'; } else { y.reminder_no_at = at; outcome = 'no_to_reminder'; }
    }
    return checkSize({ ...cur, people: { ...cur.people, [pid]: y } });
  });
  if (saved === null) outcome = 'gone';
  if (!['duplicate', 'older', 'gone'].includes(outcome)) {
    const what = { yes: 'texted YES', no: 'texted NO', still_on: 'confirmed still on', no_to_reminder: 'replied NO to the reminder' }[outcome] || 'texted a reply';
    await log(what, 'jobs/' + job.id + '/' + pid, outcome === 'saved' ? text.slice(0, 200) : '');
  }
  return outcome;
}

/* ---------------- STOP and START ---------------- */

async function onConsent(p, optedOut) {
  const from = usNumber(p.from);
  if (!from) return 'ignored';
  const who = crewWith(await listRecords('crew'), from);
  const at = new Date().toISOString();
  for (const c of who) {
    await save('crew', c.id, (cur) => {
      if (!cur) return null;
      if ((cur.sms_opt_out === true) === optedOut) return cur;
      return { ...cur, sms_opt_out: optedOut, sms_opt_out_at: at };
    });
  }
  await log(optedOut ? 'replied STOP: no more texts' : 'replied START: texts back on', who.length ? 'crew/' + who[0].id : ending(from), '');
  return who.length ? 'saved' : 'unknown';
}

/* ---------------- a text that didn't go through ---------------- */

async function onFailed(p) {
  const id = clean(p.message_id, 100);
  if (!id) return 'ignored';
  const why = clean(p.reason || p.reason_code || p.message_status, 120) || 'not delivered';
  for (const j of await listRecords('jobs')) {
    for (const [pid, x] of Object.entries(j.doc.people || {})) {
      const sms = (x && x.sms) || {};
      const kind = Object.keys(sms).find((k) => sms[k] && sms[k].id === id);
      if (!kind) continue;
      await save('jobs', j.id, (cur) => {
        const y = cur && (cur.people || {})[pid];
        if (!y || !y.sms || !y.sms[kind] || y.sms[kind].id !== id) return cur || null;
        if (y.sms[kind].failed) return cur;
        const sms2 = { ...y.sms, [kind]: { ...y.sms[kind], failed: why, failed_at: new Date().toISOString() } };
        return { ...cur, people: { ...cur.people, [pid]: { ...y, sms: sms2 } } };
      });
      await log('text not delivered (' + kind + ')', 'jobs/' + j.id + '/' + pid, why);
      return 'saved';
    }
  }
  for (const c of await listRecords('crew')) {
    const w = c.doc.sms && c.doc.sms.welcome;
    if (!w || w.id !== id) continue;
    await save('crew', c.id, (cur) => {
      const w2 = cur && cur.sms && cur.sms.welcome;
      if (!w2 || w2.id !== id || w2.failed) return cur || null;
      return { ...cur, sms: { ...cur.sms, welcome: { ...w2, failed: why, failed_at: new Date().toISOString() } } };
    });
    await log('text not delivered (welcome)', 'crew/' + c.id, why);
    return 'saved';
  }
  return 'unknown';
}

/* ---------------- the endpoint ---------------- */

export default async (req) => {
  const url = new URL(req.url);
  const host = (req.headers.get('host') || url.host).toLowerCase().replace(/:\d+$/, '');
  if (host !== teamHost()) return json(404, { error: 'not_found' });
  if (req.method !== 'POST') return json(405, { error: 'method' });
  const secret = env('SENT_WEBHOOK_SECRET');
  if (!secret || !wixReady()) return json(503, { error: 'not_ready' });
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) return json(413, { error: 'too_large' });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(413, { error: 'too_large' });
  if (!signedBySent(req.headers, raw, secret)) return json(401, { error: 'not_signed' });

  let ev;
  try { ev = JSON.parse(raw); } catch { return json(400, { error: 'bad_json' }); }
  const event = String((ev && ev.event) || '');
  const p = (ev && typeof ev.payload === 'object' && ev.payload) || {};
  if (p.channel && p.channel !== 'sms') return json(200, { ok: true, result: 'ignored' });

  try {
    let result = 'ignored';
    if (event === 'message.received') result = await onText(p);
    else if (event === 'contact.opt_out') result = await onConsent(p, true);
    else if (event === 'contact.opt_in') result = await onConsent(p, false);
    else if (event === 'message.failed' || event === 'message.blocked' || event === 'message.filtered') result = await onFailed(p);
    console.log('sent webhook: ' + (event || 'no event') + ' ' + result);
    return json(200, { ok: true, result });
  } catch (e) {
    console.error('sent webhook: ' + event + ' failed', e && (e.code || e.status || e.message));
    return json(500, { error: 'failed' });
  }
};

export const config = { path: '/api/sent/webhook' };
