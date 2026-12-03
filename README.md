# ReturnDesk

A returns desk for a small online store. Agents raise return requests, find them, review them, decide on a refund, replacement or store credit, leave notes, and close them out.

- **Deployed URL:** _not deployed yet_
- **Hours spent:** _to be filled in_
- **Stack:** Next.js 16 (App Router, route handlers), React 19, TypeScript, PostgreSQL with raw SQL through `pg`, Zod, Tailwind CSS 4
- **AI tools:** built with the help of Claude Code

## Run it

You need Node.js 20.12 or newer, and Docker (or your own PostgreSQL 13+).

```bash
npm install
cp .env.example .env
docker compose up -d --wait   # PostgreSQL on port 5433
npm run db:seed               # creates the tables and 40 sample requests
npm run dev                   # http://localhost:3000
```

**Using your own PostgreSQL:** skip the Docker step and set `DATABASE_URL` in `.env`. The user must be allowed to run `CREATE EXTENSION pg_trgm`, which ships with standard PostgreSQL.

| Command | What it does |
|---|---|
| `npm run db:setup` | Creates the tables in an empty database, without sample data |
| `npm run db:seed` | Creates the tables if missing and adds sample data. Refuses if there are already requests |
| `npm run db:reset` | **Drops all ReturnDesk data**, then sets up and seeds again |
| `npm test` | Runs the tests against `TEST_DATABASE_URL`, which they **wipe**. Docker creates this database for you |
| `npm run lint`, `npm run typecheck`, `npm run build` | The usual checks |

## Where things are

```
db/schema.sql          tables, constraints, indexes, triggers
db/cli.ts, seed-data   setup, seed and reset
src/lib/domain.ts      statuses, legal transitions, edit and removal rules (shared)
src/server/            validation, rules and SQL, database pool, error handling
src/app/api/           thin route handlers
src/components/        the interface
tests/                 rules, concurrency and list tests, through the real handlers
```

## API

| Method and path | Purpose | Success |
|---|---|---|
| `GET /api/requests` | List. `q`, `status`, `reason`, `sort`, `page`, `pageSize` (max 100) | 200 |
| `POST /api/requests` | Raise a request | 201 and `Location` |
| `GET /api/requests/:reference` | One request, its notes and its `allowedActions` | 200 |
| `PATCH /api/requests/:reference` | Correct customer or item details | 200 |
| `DELETE /api/requests/:reference` | Take it off the desk (soft delete) | 204 |
| `POST /api/requests/:reference/transitions` | Move it: `{ "to", "resolution"?, "refundAmount"? }` | 200 |
| `POST /api/requests/:reference/notes` | Add a note: `{ "body" }` | 201 |

Values are snake_case: `open`, `in_review`, `approved`, `rejected`, `completed`; `damaged`, `wrong_item`, `size_issue`, `not_as_described`, `changed_mind`; `refund`, `replacement`, `store_credit`. Sort by `createdAt`, `updatedAt`, `customerName`, `orderNumber` or `status`, with a leading `-` for descending.

```bash
curl -X POST localhost:3000/api/requests -H 'Content-Type: application/json' -d '{
  "customerName": "Asha Rao", "customerEmail": "asha@example.com", "customerPhone": "+91 98200 12345",
  "orderNumber": "ORD-9001", "itemSku": "SHOE-9", "itemName": "Running Shoes", "quantity": 1, "reason": "damaged"
}'
curl -X POST localhost:3000/api/requests/RD-1041/transitions -H 'Content-Type: application/json' \
  -d '{ "to": "in_review" }'
```

Success is `{ "data": … }`, plus `pagination` on the list. Every error the API produces has one shape:

```json
{ "error": { "code": "illegal_transition", "message": "RD-1041 is Open, so it can only move to In Review.",
             "details": { "from": "open", "to": "completed", "allowed": ["in_review"] } } }
```

| Status | `code` | `details` |
|---|---|---|
| 400 | `malformed_json` | |
| 400 | `invalid_query` | `fields` |
| 404 | `not_found` | `reference` or `path` |
| 405 | `method_not_allowed` | `allowed` |
| 409 | `illegal_transition` | `from`, `to`, `allowed` |
| 409 | `duplicate_request` | `existingReference` |
| 409 | `request_locked`, `removal_not_allowed` | `status` |
| 409 | `version_conflict` | `currentVersion` |
| 422 | `validation_failed` | `fields`: one message per field |
| 500, 503 | `internal_error`, `database_unavailable` | |

409 means the input is fine but the request's current state forbids it. 422 means the input itself must change.

## Design decisions

**Two tables, with customer and order details on the request.** ReturnDesk does not own customers or orders, the store does. Details on a decided request must never change, and a shared `customers` table would let an edit to one request alter another that is locked.

**Rules are enforced in the application and backed by the database.** The application gives the useful refusal. The database guarantees the result even if the application has a bug:

| Rule | Application | Database |
|---|---|---|
| 1. Status flow | `TRANSITIONS` map, checked under a row lock | Enum of valid statuses only |
| 2. Resolution | `assertResolution` | CHECK constraints tying status, resolution and amount together |
| 3. One live request | Explains the violation and names the existing request | Partial unique index on order and SKU |
| 4. Locked once decided | Checked under a row lock | None |
| 5. Removal | Checked under a row lock | CHECK on status, and a trigger blocking `DELETE` |
| Notes are permanent | No endpoint to change them | Trigger blocking `UPDATE` and `DELETE` |

**Concurrency.**
- *Two identical requests at once:* the unique index decides. Checking with a `SELECT` first would let both through.
- *Two agents acting on one request:* edits, transitions and removals take `SELECT … FOR UPDATE`, so the second agent is judged against the first one's result.
- *Acting on a stale screen:* each request has a `version`. `PATCH` and transitions accept the `version` the caller saw and refuse if it is out of date. The interface always sends it; it is optional so that the API stays easy to call by hand.
- I removed the row lock, and then the unique index, to confirm that the tests fail without them.

**Raw SQL instead of an ORM.** Partial unique indexes, row locks, CHECK constraints and trigram indexes are the core of this project, and they are plainest in SQL. All values are bound parameters, and sort columns come from a fixed map.

**Search uses `ILIKE '%term%'` with a trigram index,** because agents type fragments and a B-tree index cannot serve those. With 50,000 rows a rare term took about 0.2 ms using the index, against 65 ms for a full scan. Terms under three characters still scan.

**Offset paging instead of keyset.** Agents want page numbers and totals, and a small desk never pages deep. Sorting always ends with `id`, so tied rows cannot repeat or vanish between pages.

**A `transitions` endpoint instead of `PATCH { status }`.** Moving a request has its own input and rules. Keeping it separate means an edit can never change the status.

**State is checked before the resolution.** Approving an Open request reports the illegal move, not a missing resolution that would not have helped.

**References are `RD-` plus the row's identity,** generated by the database. They are short, unique and need no retry loop. Numbers can skip, because a refused insert still uses one.

**The interface uses the same public API,** so there is one contract to test. The server returns `allowedActions`, so the interface offers only legal actions without repeating the rules. Filters live in the URL, so views can be bookmarked and the back button works.

**Money is `numeric(10,2)`,** never a float column. Amounts with more than two decimals are refused instead of rounded.

## Assumptions

- **Rule 3 is keyed on order and SKU, not the customer.** An order belongs to one customer, and including the email would let a typo bypass the rule. Order numbers and SKUs are stored in uppercase for the same reason.
- **A removed Open request no longer counts as live.** Otherwise a request nobody can see would block the item for ever.
- **"Not yet decided" means Open or In Review.** All customer and item details, including the order and reason, can be edited until then.
- **Email is required and phone is optional.**
- **Order numbers and SKUs** accept letters, digits and `. _ / -`. A leading `#` is refused with a message.
- **Amounts are in rupees.** There is no upper limit tied to the order, because ReturnDesk does not know prices.
- **Resolution and refund amount are fixed once approved.**
- **Unknown fields and query parameters are refused,** so a typo is not silently ignored.

## Beyond the brief

I spent the extra effort on strengthening the rules instead of adding features: 77 integration tests including races, stale-screen detection, database-level safety nets, and a pool that survives a database restart (the API answers 503 as JSON meanwhile).

## Not done, and known limits

- **Not deployed yet.** Intended setup: Vercel with Neon. Set `DATABASE_URL` in Vercel, and run `npm run db:seed` once locally against the Neon URL. This has not been tried.
- **No login.** Anyone with the URL can use the desk, and notes do not record an author. This is what I would build next.
- **No history of status changes** beyond the last-updated time. An append-only events table would be the next step after login.
- **A malformed percent-escape in a path** (such as `/api/requests/%E0%A4%A`) is rejected by Next.js with its own HTML 400 page before any of this code runs.
- **No migration tool.** There is one schema file, which is enough until there is live data to migrate.
- **The triggers do not stop `TRUNCATE` or `DROP`.** The tests and `db:reset` rely on that.
- **No automated browser tests in the repository.** The interface was checked with a throwaway browser script, including at 375px.
