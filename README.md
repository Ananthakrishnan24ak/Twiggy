# Twiggy — Commerce API, Remote MCP Server & Genie Ordering Agent

Twiggy is a food delivery platform across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune) seeded with 120 restaurants and 3,000 dishes. It exposes:

1. **Commerce REST API (`/api/*`)** — Auth, safety profile, search & ETA filtering, menus, cart CRUD, confirmation-gated checkout, and an elapsed-time order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` / `CANCELLED`).
2. **Remote MCP Server (`/mcp`)** — Streamable HTTP transport authenticated per user with a Bearer token, exposing all 8 required tools backed by code-level guardrails.
3. **Genie Web App** — React + Vite interface with streaming Genie chat (powered by Gemini via `@google/genai`), expandable MCP tool-call traces, live SSE order-status cards pushed directly into the chat thread, a live cart panel with order preview & confirmation, Explore menu browser, Google Maps delivery tracking, Twiggy Wallet (simulated demo payments with masked UPI IDs), Light/Dark/Auto theme, and device location support.

### Bonus & UX Features
- **Time-of-day safe dish suggestions** (`GET /api/suggestions?local_hour=<0..23>&limit=4`) — Recommends open-now, diet- and allergen-safe dishes tailored to breakfast, lunch, evening snack, dinner, or late night.
- **Optional Autopilot ordering** — Opt-in toggle inside Genie that **defaults to OFF** so the standard preview-and-confirm checkout flow is always active unless explicitly enabled.

## Environment Variables

Copy `.env.example` to `.env`:

- `DATABASE_URL` — PostgreSQL connection string (Neon / Cloud SQL / local Postgres). If unset or unreachable, the server automatically falls back to a seeded in-memory database loaded from `data/twiggy_genie_v1/`.
- `PORT` — HTTP port (defaults to `3000`).
- `GEMINI_API_KEY` — Server-side Gemini API key used by Genie (`POST /api/agent/chat`) and LLM eval runs.
- `ALLOWED_ORIGINS` — Optional comma-separated list of additional allowed browser CORS origins.
- `GOOGLE_CLIENT_ID` — Optional Google OAuth 2.0 Web Client ID for verifying Google Sign-In ID tokens server-side.
- `VITE_GOOGLE_CLIENT_ID` — Same Google OAuth Web Client ID exposed to the browser sign-in button.
- `VITE_GOOGLE_MAPS_API_KEY` — Optional Google Maps JavaScript API key for live road-route delivery tracking and reverse geocoding.

## Getting Started

```bash
npm install
npm run db:push   # Creates tables in PostgreSQL (optional if using in-memory fallback)
npm run db:seed   # Seeds 120 restaurants and 3,000 dishes (safe to re-run)
npm test          # Runs guardrail, ETA, lifecycle, MCP schema & concurrency tests
npm run build     # Builds frontend + backend
npm run dev       # Starts server on http://0.0.0.0:3000
```

## Getting a Test Bearer Token (Required Eval Contract)

Create a fresh, isolated user profile and receive a bearer token usable for both REST and `/mcp`:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{ "token": "twg_..." }
```

## Connecting an MCP Client (Claude Desktop, Cursor, MCP Inspector)

Endpoint: **`POST /mcp`** (Streamable HTTP, stateless, per-user `Authorization: Bearer <token>`).

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://<your-host>/mcp",
      "headers": {
        "Authorization": "Bearer twg_..."
      }
    }
  }
}
```

### Exposed MCP Tools

All 8 tools declare typed Zod `inputSchema` and `outputSchema` definitions and return validated `structuredContent`:

| Tool | Purpose | Code Guardrail |
| --- | --- | --- |
| `search_restaurants` | Filter restaurants/dishes by city, cuisine, price, rating, spice, ETA, diet, allergens | Applies user profile automatically; flags prompt injections in merchant text |
| `get_menu` | Load restaurant menu (e.g. `R001`) with per-dish ETA & safety info | Annotates each dish with `isSafe` and `safetyReasons` |
| `add_to_cart` | Add dish (e.g. `D0001`) + quantity | Hard-blocks closed restaurants, allergen conflicts, diet violations, mixed restaurants |
| `view_cart` | Inspect active cart, subtotal, ETA, budget warning | Strictly scoped to authenticated user |
| `preview_order` | Generate 5-minute single-use `confirmationId` | Re-verifies safety; flags totals above ₹2,000 |
| `place_order` | Place order using `confirmation_id` | Rejects missing/expired/used tickets, cart drift, or >₹2,000 without `confirm_high_value: true` |
| `track_order` | Read order lifecycle status and elapsed time | Strictly scoped to authenticated user |
| `cancel_order` | Cancel order | Allowed only while `PLACED` or `ACCEPTED` |

## Running Evals (M6) & Tests

```bash
npm test      # Unit & integration tests (7/7 passing)
npm run eval  # Runs 30 sample intents from data/twiggy_genie_v1/intents.json
```

- When `GEMINI_API_KEY` is set, `npm run eval` runs 30 intents end-to-end through Genie + MCP and reports task success, constraint violations, average tool calls, latency, tokens, and estimated USD cost.
- When `GEMINI_API_KEY` is unset, it runs the deterministic MCP guardrail suite over the same 30 intents (`mcp-guardrail` mode) and writes `eval_results.json`.

### Latest Saved Eval Results (`eval_results.json`)

| Metric | Value |
| --- | --- |
| Mode | `mcp-guardrail` (run without `GEMINI_API_KEY` in sandbox) |
| Intents evaluated | 30 |
| Task success | 30 / 30 (`100.0%`) |
| Constraint violations | 0 |
| Average tool calls | 4.0 |
| Average latency | 1512.5 ms |
| Tokens / Estimated cost | 0 in / 0 out (`$0.00` — deterministic MCP run) |

> **Why the saved run is `mcp-guardrail` mode:** Running all 30 multi-step tool-calling intents end-to-end requires ~90–150 Gemini API calls. On the Free Tier for `gemini-helium` (capped at 20 requests/day), the live agent run hit `429 Rate limit exceeded` before completing the suite. To record full end-to-end LLM agent numbers, run `GEMINI_API_KEY=<your-paid-tier-key> npm run eval` locally and commit the updated `eval_results.json`.

## Challenges & How We Solved Them

| Challenge | What Happened | How We Solved It |
| --- | --- | --- |
| **Gemini Free Tier Rate Limit on Evals** | End-to-end evals across 30 intents require ~90–150 tool-calling requests, which exceeded the 20 requests/day Free Tier limit on `gemini-helium` (`429 Rate limit exceeded`). | Kept an automatic deterministic `mcp-guardrail` mode in `npm run eval` so all 30 intents and code-level guardrails stay reproducibly verified offline, while supporting live Gemini evals automatically whenever a key with higher quota is set. |
| **Double-Refund Race Condition** | During our security audit, `cancelOrder` checked order status outside the database transaction and updated without requiring status to remain `PLACED` or `ACCEPTED`, meaning two simultaneous cancel requests could both trigger a wallet refund. | Replaced the check-then-update with an atomic conditional `UPDATE` inside `db.transaction` (`WHERE id = ? AND user_id = ? AND status IN ('PLACED','ACCEPTED') RETURNING *`), plus `status != 'CANCELLED'` during status sync. Verified with concurrent requests (`[200, 409]`, refunded exactly once). |
| **Preview Ticket Burned on Insufficient Balance** | In the seeded in-memory database (which does not roll back partial writes on thrown errors), marking the preview confirmation ticket used before checking wallet balance consumed the ticket when payment failed. | Added a wallet balance pre-check before marking `usedAt`, while keeping the atomic compare-and-swap balance debit inside the transaction. |
| **Security & Payment Privacy Gaps** | Raw UPI IDs could appear in wallet/order history, there was no request throttling on auth/wallet/order/AI routes, CORS wildcarded all `*.run.app` origins, Genie chat sessions had no max size cap, and unexpected errors exposed raw messages. | Masked UPI IDs before saving (e.g., `rahul.sharma@okaxis` → `ra***@okaxis`), kept full card numbers/expiry/CVV strictly in the browser, added memory-bounded rate limiters (`trust proxy` enabled), tightened CORS to `ALLOWED_ORIGINS`/same-origin/`localhost`, added baseline iframe-safe security headers, capped in-memory sessions at 500, and sanitized unexpected errors. |
| **Google Sign-In TypeScript Verification Issue** | Building zero-dependency RS256 Google ID token verification hit a missing `crypto.JsonWebKey` TypeScript type error under the active Node types. | Defined an explicit `GoogleJwk` interface for RSA JWK verification against Google's public JWKS (`https://www.googleapis.com/oauth2/v3/certs`), enforced `nbf`/finite-`exp` checks, and wrapped key parsing/verification in `try/catch` so malformed tokens always return `401`. |
| **Zero-Setup Database Fallback** | Local previews and automated grading environments may start without a reachable PostgreSQL `DATABASE_URL`. | Added placeholder URL detection and a 2.5s connection probe in `backend/src/db/index.ts` that automatically falls back to a seeded in-memory database loaded from `data/twiggy_genie_v1/` (120 restaurants, 3,000 dishes). |
| **Missing MCP Output Schemas & Live Chat Tracking** | MCP tools only declared Zod `inputSchema` (not `outputSchema`), and live SSE order status updates refreshed the Orders view without posting into the chat thread. | Added Zod `outputSchema` definitions matching `structuredContent` across all 8 MCP tools and subscribed Genie chat to `streamOrderUpdates` so live status cards stream right inside the conversation. |

See `ARCHITECTURE.md` for design decisions and guardrail internals.
