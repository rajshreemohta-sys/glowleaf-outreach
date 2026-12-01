# Glowleaf Outreach

Glowleaf's brand manager uploads a creator roster (.xlsx). The app emails every creator the standard fee, reads their replies, negotiates within the approved maximum, escalates anything outside the brief, and sends the manager one summary when every invitation is final.

- **API:** [docs/API.md](docs/API.md)
- **Rules:** all business rules are in one pure function, [`lib/decide.ts`](lib/decide.ts), tested in [`tests/decide.test.ts`](tests/decide.test.ts).
- **AI use:** Gemini only *reads* a reply and returns JSON ([`lib/classify.ts`](lib/classify.ts)). It never decides outcomes, never writes fees and never drafts emails. Code checks every fee it reports against the message text, ORs its flags with keyword checks, and treats any failure as "unclear".
- **Fee guard:** every email goes through [`lib/send.ts`](lib/send.ts), which refuses any creator email containing an amount above that creator's max, refuses opted-out creators, and only sends to the creator or the manager.

## Roster format

| Sheet | Columns |
|---|---|
| `Creators` | `creator_id, name, email, niche, standard_fee, max_fee` |
| `Invitations` | `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email` |

Sheet names and headers are case-insensitive, and blank rows are ignored. Fees may be `10000`, `"10,000"` or `"₹10,000"`. Dates may be text (`2026-12-15`, `15/12/2026`), an Excel date or a date cell. Up to 50 invitations per upload.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill in values
npm run db:migrate
npm run dev
```

## Tests

```bash
npm test          # unit tests; plus real-Postgres pipeline tests when TEST_DATABASE_URL is set
npm run test:llm  # live Gemini classifier checks (needs GEMINI_API_KEY)
npm run fixtures  # regenerate tests/fixtures/*.xlsx
```

## Environment

See [`.env.example`](.env.example). Email mode is set only by `EMAIL_MODE` (`live` or `dry`); in dry mode nothing is sent and every email is logged. There is no switch in the web app. `ENABLE_ADVANCE_TIME=true` turns on the demo fast-forward endpoint. Its button appears only when the dashboard is opened as `/#admin=<CRON_SECRET>`.

## Scheduler

Vercel Hobby cron can only run once a day, so `vercel.json` has just a daily backstop. Point an external scheduler (e.g. cron-job.org) at `GET /api/tick` every minute with the header `Authorization: Bearer <CRON_SECRET>`.

## Safety note

The dashboard is public (no login, as the brief requires) and sends from a real Gmail account. Limits: 50 invitations per upload, a daily email cap (`DAILY_EMAIL_CAP`), email mode only changeable in the server env, and fast-forward off unless enabled and secret-protected.
