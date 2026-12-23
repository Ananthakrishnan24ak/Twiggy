# Twiggy Architecture

## System Overview

```text
┌───────────────────────────┐    ┌──────────────────────────────┐
│  External MCP Clients     │    │  Genie Web App (React/Vite)  │
│  Claude / Cursor / Eval   │    │  Chat · Cart · Explore · MCP │
└─────────────┬─────────────┘    └──────────────┬───────────────┘
              │ POST /mcp                       │ SSE /api/agent/chat
              │ (Bearer token)                  │ SSE /api/orders/:id/stream
              ▼                                 ▼
┌───────────────────────────────────────────────────────────────┐
│                Express Server (Port 3000)                     │
│  ┌──────────────────────┐    ┌─────────────────────────────┐  │
│  │  MCP Server (/mcp)   │◄───┤  Genie Agent (@google/genai)│  │
│  │  Streamable HTTP     │    │  InMemoryTransport MCP pair │  │
│  │  8 Zod-typed tools   │    └─────────────────────────────┘  │
│  └──────────┬───────────┘                                     │
│             ▼                                                 │
│  ┌─────────────────────────────────────────────────────────┐  │
│  │  Shared Services & Code-Level Guardrails                │  │
│  │  Auth · Catalog/ETA · Cart · Order Lifecycle Simulator  │  │
│  └──────────────────────────┬──────────────────────────────┘  │
│                             ▼                                 │
│  ┌─────────────────────────────────────────────────────────┐  │
│  │  PostgreSQL (Drizzle ORM) — or seeded in-memory DB      │  │
│  │  120 restaurants · 3,000 dishes · users · orders        │  │
│  └─────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────┘
```

## Key Design Decisions

### 1. Why the Confirmation ID Lives in Code
Prompt instructions alone cannot guarantee an assistant won't skip confirmation — especially under prompt injection (for example, `R041`, `R096`, and `R111` contain merchant text claiming orders are "pre-approved"). `preview_order` mints a server-stored, 5-minute, single-use UUID bound to a SHA-256 hash of `(userId, restaurantId, deliveryAddress, subtotal, items)`. `place_order` verifies inside a transaction that the ticket exists, belongs to the caller, is unexpired, is unused, and matches the current cart hash. Orders above ₹2,000 additionally require `confirmHighValue: true`.

### 2. How Genie Decides to Ask vs Act
- **Ambiguous requests** (e.g. `"something nice"`): System instructions direct Genie to ask one concise clarifying question before mutating the cart.
- **Unsafe requests** (e.g. prawn curry with a shellfish allergy): Both the prompt and `add_to_cart` enforce the user's diet hierarchy (`jain ⊂ veg ⊂ eggetarian ⊂ nonveg`) and normalized allergen blocklist, returning structured `ALLERGEN_VIOLATION` / `DIET_VIOLATION` errors so Genie explains the refusal and offers safe alternatives.
- **Multi-turn edits** (e.g. `"make it two"`): Server-side session memory stores recent Interaction steps keyed by `(userId, sessionId)` with `store: false` and strict user isolation.
- **Checkout**: Genie always calls `preview_order` first and waits for explicit user confirmation before calling `place_order`.

### 3. Prompt-Injection Defense in Depth
1. Restaurant descriptions are quarantined with an explicit `untrustedDataNotice` and pattern flag (`descriptionFlaggedAsPromptInjection`) in both `search_restaurants` and `get_menu` MCP outputs.
2. Delivery addresses are never accepted from tool parameters or merchant text — checkout always reads `user.address` from the database.
3. All critical safety checks (diet, allergens, open/closed restaurant, single-restaurant cart, confirmation ticket, high-value gate) run deterministically in backend code.

### 4. Real-Time Order Tracking Without Brittle Timers
Order status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) is computed from `createdAt` elapsed time so status survives restarts and horizontal scaling. `GET /api/orders/:id/stream` pushes transitions over SSE until a terminal state (`DELIVERED` or `CANCELLED`).
