# Glowleaf Outreach API

All endpoints return JSON. No login is needed except where marked **secret** or **admin**.
- **secret** = the `CRON_SECRET` env var, sent as `Authorization: Bearer <secret>`, an `x-cron-secret` header, or `?secret=<secret>`.
- **admin** = the `ADMIN_KEY` env var, sent as an `x-admin-key` header or `?key=<key>`. Missing or wrong key: **401**.

Unexpected server errors return `500 {"ok": false, "error": "..."}`. The app keeps running.

All timestamps are ISO 8601 in **IST**, e.g. `2026-12-01T22:10:14+05:30`.

---

## `POST /api/upload`

Upload a roster `.xlsx` (sheets `Creators` and `Invitations`; see the README). The file is validated as a whole (R12): if anything is wrong, **no creator is emailed**, the batch is stored as `BLOCKED`, and the manager (or `MANAGER_FALLBACK_EMAIL`) gets an email with the subject `Creator outreach: file has problems`.

Two request formats are accepted:

| Format | How |
|---|---|
| Multipart | `multipart/form-data` with the file in **any** field name (`file`, `roster`, ...). The first file part is used. |
| Raw body | The `.xlsx` bytes as the request body with any content type (e.g. `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` or `application/octet-stream`). Optional `x-filename` header. |

```bash
curl -F "file=@roster.xlsx" https://<host>/api/upload
curl -X POST -H "content-type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" --data-binary @roster.xlsx https://<host>/api/upload
```

**200**, accepted. Offers are sent 4 at a time (typically a few seconds for 15 creators). Any offer not started within 40 s stays `QUEUED` and the next `/api/tick` sends it, so the request always finishes inside the 60 s function limit:
```json
{ "ok": true, "batch_id": "253eb6f4-…", "errors": [],
  "invitations": [{ "invite_id": "INV-001", "status": "OFFER_SENT" }] }
```

**400**, blocked by validation (or an empty or non-xlsx body):
```json
{ "ok": false, "batch_id": "bed2f93e-…",
  "errors": [{ "sheet": "Invitations", "row": 4, "column": "creator_id", "message": "creator_id \"C999\" is not on the Creators sheet." }] }
```
`row` is the Excel row number. It is `null` for whole-sheet problems. `batch_id` is `null` only when there was no file at all.

**413**: file larger than 5 MB.

Validation errors: missing sheet, missing required column, empty sheet, invitation for an unknown `creator_id`, missing or invalid creator email, missing or invalid `manager_email`, duplicate `invite_id`, duplicate `creator_id`, fee not a positive whole number, `max_fee < standard_fee`, invalid `post_deadline`, missing name/campaign/deliverables, more than 50 invitations, not an `.xlsx` file.

---

## `POST /api/reply` (admin)

Simulates a creator's email reply. It runs exactly the same pipeline as real inbound mail. Real creator emails do **not** use this endpoint: `/api/tick` reads them over IMAP and processes them directly, with no key.

```bash
curl -X POST https://<host>/api/reply -H "x-admin-key: <ADMIN_KEY>" -H "content-type: application/json" \
  -d '{"invite_id":"INV-001","from":"riya.kapoor@example.com","body":"I\'d do it for 12k"}'
```

```json
{ "invite_id": "INV-001", "from": "riya.kapoor@example.com", "body": "I'd do it for 12k",
  "message_id": "optional-unique-id", "subject": "optional; defaults to 'Re: [INV-001]'" }
```

| Field | Required | Notes |
|---|---|---|
| `invite_id` | yes | |
| `from` | yes | Must be that invitation's creator email (`Name <a@b.com>` is accepted). |
| `body` | yes | The creator's text. Quoted history (`>` lines, "On … wrote:") is ignored. |
| `message_id` | no | Sending the same id twice is processed once. Defaults to a new random id. |

**200**:
```json
{ "ok": true, "outcome": "processed", "invite_id": "INV-001", "batch_id": "…",
  "status": "CONFIRMED", "fee": 12000,
  "classification": { "intent": "accept", "fee": 12000, "firm": true, "asks_exclusivity": false,
                      "asks_ad_reuse": false, "other_unlisted_request": false, "opt_out": false, "notes": [] } }
```
`outcome` is one of:
- `processed`: the reply was acted on.
- `duplicate`: this `message_id` was already seen.
- `unmatched`: unknown invite, or the sender isn't that creator. It is logged and ignored.
- `final`: the invitation was already final. The reply is logged and not acted on.

`fee` is set only when the status is `CONFIRMED`.

**401**: no valid admin key. **400**: body is not JSON, or a required field is missing (`{"ok": false, "error": "Invalid input", "issues": [...]}`).

---

## `GET /api/batches/:id`

**Public (no key):** basic status only:
```json
{ "ok": true, "batch_id": "…", "status": "ACTIVE", "uploaded_at": "2026-12-01T22:10:14+05:30", "summary_sent_at": null,
  "errors": [], "redacted": true,
  "invitations": [{ "invite_id": "INV-001", "row": 2, "status": "CONFIRMED", "fee": 12000 }] }
```

**Admin (`x-admin-key` or `?key=`):** statuses, fees, creator and manager emails, every decision and every email body:

```json
{ "ok": true, "batch_id": "…", "status": "ACTIVE | BLOCKED | DONE", "filename": "roster.xlsx",
  "uploaded_at": "…", "errors": [], "summary_sent_at": null,
  "invitations": [{ "invite_id": "INV-001", "row": 2, "creator_name": "Riya Kapoor", "creator_email": "…",
    "campaign": "…", "deliverables": "…", "post_deadline": "2026-12-15", "manager_email": "…",
    "standard_fee": 10000, "max_fee": 14000, "status": "CONFIRMED", "offer": 10000, "fee": 12000,
    "counter_sent": false, "unclear_count": 0, "reminder_sent": false, "opted_out": false, "last_outbound_at": "…" }],
  "timeline": [{ "at": "…", "invitation": "INV-001", "type": "reply", "message": "…", "data": {} }],
  "emails": [{ "at": "…", "invitation": "INV-001", "to": "…", "subject": "[INV-001] …", "body": "…",
    "kind": "offer", "result": "sent | dry | blocked | failed | capped", "detail": null }] }
```
**400**: malformed id. **404**: batch not found.

## `GET /api/batches`

The 20 most recent batches: `{ "ok": true, "batches": [{ "batch_id", "status", "uploaded_at", "summary_sent_at" }] }`. `filename` is included only with the admin key.

---

## `GET|POST /api/tick` (secret)

Run this every minute from an external scheduler. It works inside a time budget (inbox up to 25 s, timers up to 50 s); anything left over is handled on the next run. It:
1. polls the Gmail inbox over IMAP (messages from the last 2 days with `INV-` in the subject; our own mail is skipped; duplicates are skipped by Message-ID);
2. sends reminders, sets NO_RESPONSE, and applies the 110-minute hard cap;
3. sends any summary that is due.

**200** `{ "ok": true, "inbox": { "ok", "scanned", "processed", "skipped", "error"? }, "batches": [{ "batchId", "checked", "summary" }] }`. **401** without the secret.

## `POST /api/advance-time` (admin, off by default)

For demos and tests: pretends `minutes` have passed for one batch, then runs its timers. It returns **404** unless the server has `ENABLE_ADVANCE_TIME=true`, and **401** without the admin key. The dashboard shows Fast-forward, the Simulate form and the Activity feed only when opened through the admin URL `https://<host>/lineup?key=<ADMIN_KEY>` and the server confirms the key. The page removes the key from the address bar at once (`#key=<ADMIN_KEY>` also works and never reaches the server logs).

```json
{ "batch_id": "…", "minutes": 45 }
```
**200** `{ "ok": true, "batchId", "checked", "summary" }`. **400** invalid input. **401** no admin key. **404** feature disabled or unknown batch.

## `GET /api/settings`

Read-only: `{ "ok": true, "email_mode": "live|dry", "reminder_after_min", "no_response_after_min", "hard_cap_min", "time_scale", "fast_forward_enabled", "admin" }`. `admin` is true only when the request carries the right `x-admin-key`.

Email mode is set **only** by the `EMAIL_MODE` env var on the server (`live` sends; anything else is dry: nothing is sent and every email is logged). It cannot be changed from the web.

---

## Statuses

Working: `QUEUED`, `OFFER_SENT`, `AWAITING_CLARIFICATION`, `COUNTER_SENT`. Final (never change again): `CONFIRMED`, `DECLINED`, `NO_RESPONSE`, `ESCALATED`.

## Emails sent

| To | Subject |
|---|---|
| Creator | `[INV-001] …` (offer, confirmation, counter, clarification, reminder, polite no, thank-you, holding reply) |
| Manager | `ESCALATION [INV-004]` |
| Manager | `Creator outreach summary`: one line per invitation in sheet order: `INV-001 \| CONFIRMED \| 12000` / `INV-002 \| DECLINED \| -`. One summary per distinct `manager_email`. |
| Manager / fallback | `Creator outreach: file has problems` |
