# bookhbs.com, crew.hairbysusy.com and team.hairbysusy.com

These live in this repository, all on one Netlify project, which deploys it automatically:

1. **bookhbs.com**: HBS on one site. The home page is "Need a stylist fast?" (the `/book/` pages), where clients post a job and pay the booking fee, and stylists apply at **bookhbs.com/apply**. Client posting opens on Susy's word: until then bookhbs.com says booking opens soon and takes no jobs (see "Opening client posting" below).
2. **crew.hairbysusy.com**: the On-Call Team sign-up's old address. Its page sends visitors to bookhbs.com/apply; the city confirmation links (/city/) still open here.
3. **team.hairbysusy.com**: Susy's Crew, the private team app. Only the Google accounts listed in `ALLOWED_EMAILS` can sign in. It stays on its own address, apart from the public site.

The test link for the client pages is https://hairbysusy-crew.netlify.app/book/ (marked as a test link, hidden from search): it can always post, as a test. The client pages never open on the crew or team sites. Deploy previews show the pages too, but can't post: Netlify keeps the Wix key out of deploy previews of this public repository, which is the safe setting.

## Files

- `site/`: the sign-up page and privacy terms, plus `_headers` (security rules) and `_redirects` (which address shows what)
- `site/apply/`: the sign-up page at /apply/ (bookhbs.com/apply). It is the same file as `site/index.html`; edit both. The form sends applications to /apply/, so no rule in `_redirects` may ever match /apply/ (a rule there would swallow them).
- `site/team/`: the team app's page (no data in it; it loads everything after sign-in)
- `netlify/functions/submission-created.mjs`: runs on every new application
- `netlify/functions/team-api.mjs`: the team app's server at `/api/team/*`
- `netlify/functions/sent-webhook.mjs`: takes texts back from the crew (YES, NO, STOP) at `/api/sent/webhook`
- `netlify/lib/team/`: shared server code (Google sign-in check, Wix storage, Wix Contacts, texts through Sent in `texts.mjs`)
- `site/book/`: the HBS client pages: home, post a job (six steps), the client's private job page, each stylist's private job page (`/book/s/`), terms and privacy summaries
- `netlify/functions/book-api.mjs`: the client pages' server at `/api/book/*` (post, pay, the client's job, the address, the stylist's job and her answer)
- `netlify/lib/book/`: the job rules and booking fee (`rules.mjs`), Wix storage (`store.mjs`), the Wix Payments checkout (`pay.mjs`), what happens after payment (`flow.mjs`), the signed private links (`links.mjs`) and client voice notes (`voice.mjs`)

## Where data lives

No applicant data is stored in this repository.

- Applications are stored in Netlify Forms (form name `crew`). Email alerts are set in Netlify under Forms > Submission notifications.
- The team app keeps its records in the Hair By Susy Wix site, in CMS collections only site admins can open: `HbsTeamCrew`, `HbsTeamJobs`, `HbsTeamInbox` (new applications), `HbsTeamSessions` (sign-ins, stored as hashes) and `HbsTeamLog` (who signed in and what changed, without the values).
- Each application is also added to Wix Contacts (tagged "Crew" and "Crew: To review", plus "Crew: <city>").
- Client jobs are kept in the Hair By Susy Wix site, in the admin-only CMS collection `HbsClientJobs` ("HBS: Client jobs"). Each job's private link key is stored only as a SHA-256 hash. Jobs posted from a test link are marked "Test job".
- Client voice notes are kept in the admin-only CMS collection `HbsVoiceNotes` ("HBS: Voice notes"), split into parts of up to 240,000 characters (base64) each, titled with the job code ("TEST" for test links). The job record says which note is current; a newer note from the client replaces the older one, whose parts are removed.
- Booking fees are paid through Wix Payments on the Hair By Susy site. Each one is an order named "HBS booking fee · Job <code> · <city>, <date>" ("TEST · " in front for test links), so refunds are made from that order in the Wix dashboard.

## Netlify environment variables

Set these in Netlify under Project configuration > Environment variables, with the Functions scope. Secrets are pasted in by Susy or Victor, never committed.

| Variable | What it is | Secret |
| --- | --- | --- |
| `WIX_API_KEY` | Wix API key for the Hair By Susy site, with Contacts and CMS (Wix Data) permissions. The client pages also need checkout and order permissions on the same key (see below) | yes |
| `GOOGLE_CLIENT_ID` | OAuth client ID (Google Cloud > Credentials, type Web application) | no |
| `GOOGLE_CLIENT_SECRET` | that client's secret | yes |
| `ALLOWED_EMAILS` | the Google accounts that may sign in, separated by commas | no |
| `SENT_API_KEY` | API key of the Hairbysusy sender profile in Sent: job texts to the crew and the new-application alert | yes |
| `SENT_WEBHOOK_SECRET` | the signing secret of the Sent webhook (starts with `whsec_`), so only Sent can deliver replies | yes |
| `ALERT_TO` | US numbers in +1 format, separated by commas, that get a text for each new application | no, but keep personal numbers out of this repository |

Changes to variables take effect on the next deploy.

## Security in short

- Sign-in: Google authorization-code flow with PKCE, state and nonce; the server verifies Google's signature, issuer, audience, expiry and a verified email, then checks `ALLOWED_EMAILS`.
- Session: a random token in a `__Host-` cookie (HttpOnly, Secure, SameSite=Strict), signed, stored in Wix only as a SHA-256 hash, 14 days. Checked against `ALLOWED_EMAILS` on every request.
- Every change must come from the app's own page (custom header, Origin and Fetch-Metadata checks, JSON only). Records are size- and shape-checked; concurrent saves can't overwrite each other.
- The page allows only its own scripts (strict Content-Security-Policy, no inline code), can't be framed, and isn't indexed.
- The Wix key never reaches a browser. The app can ask Wix for eight crew-only things, and gets back only the fields it needs.

Updates pushed to the main branch are published automatically.

## Job texts to the On-Call Team (Sent)

Texts go out from the number of the "Hairbysusy" sender profile in Sent (a US 10DLC number registered with the carriers for job availability texts), only from the team app's server, and only with templates Sent has approved: job offer, booked, job details (the address and brief, to the booked person only), the day-before reminder, filled, cancelled, the welcome text for someone just approved, and the new-application alert. The template ids and the profile id are in `netlify/lib/team/texts.mjs`.

- **Who gets texts:** approved crew who ticked the texting box on the sign-up form, with a US number, who haven't replied STOP. Everyone else is emailed or texted from the team's own phone, as before. The crew record shows each person's texting status.
- **Sending:** approving someone offers **Text [name]**, the welcome from the Hairbysusy number (it is also the confirmation carriers expect as the first text after sign-up), and marks them as told; **Job available** texts everyone it can and opens Gmail for the rest, with **Select all** and **Clear all** on the list of people; each job card has **Text** for anyone not asked yet; **Let people know** texts the booked confirmation, then the job details (only once the job has an address: **Add address** on the job card or in the new-job sheet; offers never carry it), and the filled and cancelled notices. The server texts each person once per message (Sent idempotency keys), even if a request is repeated, and saves who was texted on the job.
- **Replies:** Sent delivers texts back to `/api/sent/webhook`, signed (Standard Webhooks, HMAC-SHA256, 5 minutes). A text is matched to the crew member by number and to the job they were most recently asked about. YES or NO sets their answer; anything else is saved as their reply for the team to read. A booked person's answer never changes by text. STOP and START switch texts off and on for that person. Texts not about a job are kept on the crew record; numbers not on the crew are logged by their last 4 digits only. A text that couldn't be delivered is marked on the job.
- **Reminders:** `netlify/functions/job-reminders.mjs` runs every day at 17:00 UTC (noon in New York, 9 AM in Los Angeles) and texts each booked person whose job is tomorrow, once: "Reply YES to confirm you're still on." Their YES shows as confirmed; a NO puts "replied NO to the reminder, call them" at the top of the job. A text never unbooks anyone.
- **On or off:** texts go out only while `TEXTS_ON` in `netlify/lib/team/texts.mjs` is `true` (on since Dec 24, 2026) and `SENT_API_KEY` is set. `SENT_API_KEY` is the Hairbysusy profile's own key (made in the Sent dashboard with the profile selected, Developer role), so it can only act for that profile: Sent sends from its number with its templates. An organization key would send as the organization, which has no number. A webhook on the Hairbysusy profile in the Sent dashboard sends `message` and `contact` events to `https://team.hairbysusy.com/api/sent/webhook`, and its signing secret goes in `SENT_WEBHOOK_SECRET`. Netlify picks up changed environment variables only on the next deploy.

## HBS client pages: how the booking fee works

1. The client fills in six steps. Nothing is sent until they tap "Pay ... and post".
2. The server checks every field again (only open cities: New York for now; budget $50 to $20,000 per stylist, from $5 on test links; a same-day call time at least an hour ahead), saves the job unpaid, and asks Wix for a checkout for exactly 30% of the budget times the number of stylists. The client can't change the amount on the checkout.
3. After paying, Wix sends the client to their private job page. The server finds the paid Wix order and only then marks the job posted. An unpaid job can be paid from the same page for 48 hours.
4. Limits: 6 jobs an hour from one connection, 60 an hour in all, 8 checkouts per job.

Before it can take payments, the Wix key needs two more permissions: generating checkout sessions and reading orders. Without them the job is still saved and the page says payments aren't switched on yet.

## HBS client jobs: after the client pays

1. The job shows in the team app under **Clients**, with the client's details, the booking fee and Wix order number, and the approved full-job stylists who take clients in that city (fastest to reply first).
2. **Text** opens Messages with the job and that stylist's own link (`/book/s/`). She taps "I'm available" or "Not this time" on that page, and the answer shows in the team app. The client's job page shows each yes, without names.
3. The team calls who said yes, then taps **Book**. Once enough stylists are booked the job is matched: the others who said yes see it went to another stylist, the booked stylist sees the client's first name, and the client sees the stylist's first name and adds the exact address. The stylist sees the address from the day before the job.
4. **Text client** and **Text booked** send the right message with the right link. Until texting through Sent is switched on, these texts go from the team's own phone.
5. Cancelling a job in the team app tells everyone on their pages. Refunds are made from the Wix order.

**Voice notes.** On the job step, a client can record a voice note of up to 1 minute to explain the job. Only the HBS team hears it: it's sent right after the job is saved and before the checkout (`POST /api/book/voice`), and if it fails the client is told and the checkout opens anyway. The server takes it only with the job's own private link, within 3 hours of posting, at most 4 per job (each replaces the one before) and 30 an hour from everyone together, up to 1.2 MB, and only if its first bytes are a real recording (MP4/M4A, WebM, Ogg, AAC or MP3). In the team app the job shows **Voice note · 0:42**; it plays in a bar at the bottom of the screen and each play is logged in `HbsTeamLog`. Stylists' pages and the client's job page never include it. The page asks for the microphone only when the client taps record, which `_headers` allows for this site's own pages only (`microphone=(self)`).

Private links are signed, not stored (`links.mjs`): each one is an HMAC of the job (and stylist) under a key derived from `GOOGLE_CLIENT_SECRET`, so the team app can rebuild any link and nothing in Wix can be turned into one.

To open another city, set `open: true` for it in `netlify/lib/book/rules.mjs` and in `site/book/post.js`.

## bookhbs.com

`_redirects` does the routing: bookhbs.com/ shows the HBS home page (`/book/`), www.bookhbs.com goes to bookhbs.com, /crew and /join go to /apply/, /team goes to team.hairbysusy.com, and /city links go to crew.hairbysusy.com (where that page's server answers).

**Client posting on bookhbs.com** has been open since Nov 24, 2026, on Susy's word. The switch is `LIVE_OPEN`, in `netlify/lib/book/rules.mjs` (which the server enforces) and in `site/book/common.js`. To close it again: set both to `false`; put back the two lines that send the posting page home, just above the `www.bookhbs.com` rules in `_redirects` (`https://bookhbs.com/book/post  https://bookhbs.com/  302!` and the same for `/book/post/*`); and in `site/book/index.html` put `hidden` back on `menuPost`, `heroPost`, `againOpen` and `againPost` and take it off `heroSoon`, `againSoon` and `againMail` (while closed, the home page's Get a stylist buttons open an email to info@hairbysusy.com). Still to do for the public launch: let search engines see the home page (its `noindex` tag; the job pages stay `noindex`) and publish the full terms and privacy policy.

