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

> To record full end-to-end LLM agent numbers, run `GEMINI_API_KEY=<your-key> npm run eval` locally (or against your deployed environment) and commit the updated `eval_results.json`.

See `ARCHITECTURE.md` for design decisions and guardrail internals.
