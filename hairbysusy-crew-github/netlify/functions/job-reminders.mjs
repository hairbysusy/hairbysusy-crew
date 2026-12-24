// The day before a job, texts each booked person a reminder from the Hairbysusy number:
// "Reply YES to confirm you're still on." Runs once a day. Each person is reminded once per job,
// and only if they agreed to texts. Their YES or NO comes back through sent-webhook.mjs and
// shows on the job in the team app.

import { listRecords, writeRecord, logActivity, wixReady } from '../lib/team/wix.mjs';
import { TEMPLATES, textsReady, whyNotTextable, usNumber, noticeParams, sendAll, hasDate } from '../lib/team/texts.mjs';
import { checkSize } from '../lib/team/validate.mjs';

const WHO = 'reminders';
const MAX_PER_RUN = 200;

// Tomorrow, by the calendar in New York. At 17:00 UTC it's noon in New York and 9 AM in Los Angeles,
// and tomorrow is the same day in both.
export function tomorrow(now = Date.now()) {
  return new Date(now + 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

export async function sendReminders(now = Date.now()) {
  if (!textsReady() || !wixReady()) return { off: true, sent: 0, failed: 0 };
  const day = tomorrow(now);
  const [jobs, crew] = await Promise.all([listRecords('jobs'), listRecords('crew')]);
  const byId = new Map(crew.map((r) => [r.id, r.doc]));
  const items = [], order = [];
  for (const j of jobs) {
    const d = j.doc || {};
    if (d.sample || d.status === 'cancelled' || d.status === 'draft' || !hasDate(d) || d.date !== day) continue;
    for (const [pid, x] of Object.entries(d.people || {})) {
      if (!x || x.state !== 'booked' || x.reminded_at) continue;
      const p = byId.get(pid);
      if (whyNotTextable(p)) continue;
      items.push({ to: usNumber(p.phone), template: TEMPLATES.reminder, parameters: noticeParams(d, p), key: 'hbs-reminder-' + j.id + '-' + pid });
      order.push({ job: j.id, pid });
    }
  }
  items.splice(MAX_PER_RUN); order.splice(MAX_PER_RUN);
  const results = items.length ? await sendAll(items) : [];
  const at = new Date(now).toISOString();
  const sentByJob = new Map();
  results.forEach((r, i) => {
    if (!r.ok) return;
    const { job, pid } = order[i];
    if (!sentByJob.has(job)) sentByJob.set(job, []);
    sentByJob.get(job).push({ pid, id: r.id });
  });
  for (const [jobId, sent] of sentByJob) {
    await writeRecord('jobs', jobId, (cur) => {
      if (!cur) return null;
      const next = { ...cur, people: { ...(cur.people || {}) } };
      for (const s of sent) {
        const x = next.people[s.pid];
        if (!x) continue;
        next.people[s.pid] = { ...x, reminded_at: at, sms: { ...(x.sms || {}), reminder: { id: s.id, at } } };
      }
      return checkSize(next);
    }, WHO);
  }
  const failed = results.filter((r) => !r.ok).length;
  if (results.length) await logActivity(WHO, 'texted reminders', 'jobs on ' + day, (results.length - failed) + ' sent' + (failed ? ', ' + failed + ' failed' : '')).catch(() => {});
  return { day, sent: results.length - failed, failed };
}

export default async () => {
  try {
    console.log('reminders: ' + JSON.stringify(await sendReminders()));
  } catch (e) {
    console.error('reminders failed', e && (e.code || e.status || e.message));
  }
  return new Response('ok');
};

export const config = { schedule: '0 17 * * *' };
