# Security Summary

**Reviewed Files**: 22  
**Issues Resolved**: 8 (plus 5 manual follow-up items noted below)

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Double-Refund Race Condition | `backend/src/services/order.service.ts` | 727 | `cancelOrder` checked order status outside the database transaction and updated the order row without requiring its status to still be `PLACED` or `ACCEPTED`. Two simultaneous cancel requests could both refund a wallet-paid order. | High | Fixed | Moved the status check into an atomic conditional update (`userId` matches and status is `PLACED` or `ACCEPTED`) inside the transaction, throwing `409` if no row transitioned and refunding only when the update succeeded. |
| Status Sync Overwrite Race | `backend/src/services/order.service.ts` | 532 | Background status sync updated orders without excluding `CANCELLED` rows, so a stale read could revert a freshly cancelled order. | Medium | Fixed | Added a `status != 'CANCELLED'` condition to the update query. |
| Missing Rate Limiting | `backend/src/lib/rateLimit.ts`, `backend/src/routes/auth.routes.ts`, `backend/src/routes/wallet.routes.ts`, `backend/src/routes/order.routes.ts`, `backend/src/routes/agent.routes.ts` | 1 | Sign-in, signup, Google Sign-In, eval token, wallet top-up, order placement, and Genie chat routes had no request throttling, leaving them open to password guessing, spam accounts, and AI quota drain. | Medium | Fixed | Added a memory-bounded rate limiter (with `trust proxy` enabled for accurate client IPs behind Railway) and applied per-minute limits across those endpoints. |
| Overly Broad CORS Origin Rule | `backend/src/index.ts` | 48 | Any origin ending in `.run.app` was allowed by CORS, not just this app's own domain. | Medium | Fixed | Replaced the `.run.app` wildcard with an exact check against configured `ALLOWED_ORIGINS`, same-origin request `Host`, and `localhost`/`127.0.0.1`. |
| Missing HTTP Security Headers | `backend/src/index.ts` | 29 | Responses exposed `X-Powered-By: Express` and lacked standard browser hardening headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`). | Low | Fixed | Disabled `x-powered-by` and added baseline security headers while keeping iframe previews and same-origin geolocation working. |
| Verbose Internal Error Messages | `backend/src/index.ts`, `backend/src/routes/agent.routes.ts`, `backend/src/mcp/server.ts` | 98 | Unexpected database or runtime errors sent raw exception messages back to clients. | Low | Fixed | Logged unexpected errors server-side and returned safe generic messages to callers. |
| Unbounded Session Memory | `backend/src/services/agent.service.ts` | 12 | In-memory Genie chat sessions only pruned by 1-hour expiry with no cap on total sessions, allowing memory exhaustion from session ID churn. | Low | Fixed | Capped the store at 500 sessions, evicting the oldest entries when full. |
| Google Token Edge-Case Hardening | `backend/src/lib/googleAuth.ts` | 130 | Missing `nbf` (not-before) claim validation, finite check on `exp`, and `try/catch` around RSA key parsing/verification. | Low | Fixed | Added `nbf` and finite `exp` checks and wrapped key verification so malformed payloads return `401` instead of `500`. |
| Confirmation Ticket Preservation | `backend/src/services/order.service.ts` | 438 | `placeOrder` marked the preview ticket used before checking wallet balance, which burned the ticket on insufficient funds when running in in-memory mode. | Low | Fixed | Added a wallet balance pre-check before marking the ticket used while preserving the atomic balance debit inside the transaction. |
| Simulated Wallet Top-Ups | `backend/src/services/wallet.service.ts` | 122 | Twiggy Wallet top-ups are simulated with no payment gateway verification, allowing any signed-in user to credit demo balance up to ₹200,000. | High (if real money) | Needs Follow-Up | Keep for demo mode only. Before accepting real money, integrate server-side verified webhooks from Razorpay or Stripe. |
| Unauthenticated Test Token Route | `backend/src/routes/auth.routes.ts` | 140 | `POST /api/eval/token` creates accounts without requiring sign-in because it is part of the automated grading contract. | Medium (in public prod) | Needs Follow-Up | Rate-limited now (20 req/min/IP). Disable or gate behind an environment flag/secret before launching to the general public. |
| Google Account Linking by Email | `backend/src/services/auth.service.ts` | 250 | A verified Google Sign-In links directly to an existing account matching that email. In public apps, an attacker could pre-register someone else's email with a password before the owner uses Google Sign-In. | Medium (in public prod) | Needs Follow-Up | Add email verification for password signups or separate password vs. Google account linking before opening to untrusted public signups. |
| Exposed Maps Key Shared in Chat | External (Google Cloud Console) | — | A Google Maps API key was previously pasted in chat (not hardcoded in the codebase). | Medium | Needs Follow-Up | Rotate the key in Google Cloud Console and add HTTP referrer restrictions limited to your app domains. |
| Transitive Dev Advisory (`esbuild`) | `bun.lock` (`drizzle-kit`) | — | `bun audit` reported 1 moderate advisory affecting the `esbuild <= 0.24.2` dev server bundled inside `drizzle-kit`. | Low (dev only) | Needs Follow-Up | Not used by the production server (`node dist/index.js`). Monitor for a newer `drizzle-kit` release when upgrading dev tooling. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Passwords & Session Tokens | `backend/src/services/auth.service.ts`, `backend/src/lib/auth.ts` | Passwords use `bcryptjs` hashes; bearer tokens are random 24-byte values stored only as SHA-256 hashes with expiration checks. |
| API Keys & Secrets | `.env.example`, `backend/src/services/agent.service.ts` | No hardcoded keys or secrets found in source code; `GEMINI_API_KEY` stays strictly server-side. |
| Database Queries | `backend/src/services/*.ts` | All queries use parameterized Drizzle ORM builders with no raw SQL string interpolation. |
| Access Control | `backend/src/routes/*.ts`, `backend/src/services/order.service.ts` | Protected routes enforce `requireAuth`, and order/cart/wallet queries filter by `eq(..., user.id)`. Cross-user order view/cancel returned `404`. |
| XSS & Prompt Injection | `frontend/src/`, `backend/src/mcp/server.ts`, `backend/src/lib/guardrails.ts` | React escapes rendered text safely (no untrusted `innerHTML` or `dangerouslySetInnerHTML`); diet, allergen, closed-restaurant, and high-value (> ₹2,000) rules are enforced in backend code regardless of prompt text. |
| Payment Privacy | `frontend/src/payment.ts`, `backend/src/services/wallet.service.ts` | Full card numbers, expiry, and CVV never leave the browser; only card brand and last 4 digits are sent. UPI IDs are masked (e.g., `au***@okaxis`) before storing in wallet history or order records. |
| Google Sign-In Verification | `backend/src/lib/googleAuth.ts` | Strictly verifies `RS256` signature against Google's public JWKS, plus `kid`, `iss`, `aud`, `exp`, `nbf`, and `email_verified === true`. |

---

## PoC Verification

### Double-Refund Race Condition on Concurrent Order Cancellation

#### Summary
| Field | Value |
|---|---|
| Issue Type | Race Condition / Double Refund |
| Impact | High |
| Affected File | `backend/src/services/order.service.ts:727` |
| Test Scenario | Fire two simultaneous `POST /api/orders/:id/cancel` requests against a freshly placed Twiggy Wallet order funded with ₹1,000 (dish total ₹272). |

#### How It Was Fixed
Inside `db.transaction`, `cancelOrder` now performs a single conditional update requiring `orders.id`, `orders.userId`, and `orders.status` in `("PLACED", "ACCEPTED")` and checks `.returning()`. Only the single request that actually transitions the row to `CANCELLED` executes `refundWalletTx`; any racing request sees zero updated rows and throws `409 ALREADY_CANCELLED`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Two parallel `POST /api/orders/ORD-4C9B4091/cancel` requests arrive at `order.routes.ts:156` | Both enter `cancelOrder` |
| 2 | Atomic conditional `UPDATE orders SET status='CANCELLED' ... WHERE id=? AND user_id=? AND status IN ('PLACED','ACCEPTED') RETURNING *` runs at `order.service.ts:727` | First request updates 1 row; second request updates 0 rows |
| 3 | First request executes `refundWalletTx` once; second throws `409 ALREADY_CANCELLED` | **Handled Safely** (`statuses: [200, 409]`, `finalBalance: 1000`, `refundCount: 1`) |

#### Conclusion
**Fix Verified** - Concurrent cancellation requests can no longer issue duplicate refunds to a user's wallet.

---

### Unrelated `*.run.app` CORS Origin & Security Headers

#### Summary
| Field | Value |
|---|---|
| Issue Type | Overly Broad CORS Policy & Missing Browser Hardening Headers |
| Impact | Medium |
| Affected File | `backend/src/index.ts:29` |
| Test Scenario | Send `GET /api/health` with `Origin: https://unrelated-other-app.run.app` and inspect response headers. |

#### How It Was Fixed
Removed the wildcard `.run.app` hostname match in favor of exact matches against `ALLOWED_ORIGINS`, the current request's `Host` header (same-origin), and `localhost`/`127.0.0.1`. Disabled `x-powered-by` and added `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=(self)`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives with `Origin: https://unrelated-other-app.run.app` | Security headers middleware sets `nosniff`, `referrer-policy`, `permissions-policy` |
| 2 | CORS delegate evaluates `origin` at `backend/src/index.ts:48` | Does not match `ALLOWED_ORIGINS`, `localhost`, or request `Host` |
| 3 | Response returned with `Access-Control-Allow-Origin` omitted and `X-Powered-By` absent | **Handled Safely** (`acaoEvilRunApp: null`, `xPoweredBy: null`, `nosniff: "nosniff"`) |

#### Conclusion
**Fix Verified** - Unrelated third-party `.run.app` origins are no longer granted cross-origin access, and responses include baseline browser protections without breaking the embedded preview.

---

### Rate Limiting, Auth Scoping & Ticket Preservation

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Throttling / Cross-User Access Check / Ticket Consumption Order |
| Impact | Medium |
| Affected File | `backend/src/lib/rateLimit.ts`, `backend/src/routes/*.ts`, `backend/src/services/order.service.ts:438` |
| Test Scenario | Send unauthenticated requests to `/api/wallet`, `/api/orders`, `/api/cart`, `/api/suggestions`; check rate-limit headers on `/api/eval/token`; attempt User 2 viewing/cancelling User 1's order; attempt paying with an empty wallet and then reusing the preview ticket after topping up. |

#### How It Was Fixed
Added per-IP/per-user rate-limiting middleware across auth, eval token, wallet top-up, order write, and Genie chat routes, and added a wallet balance pre-check before consuming a preview confirmation ticket.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated calls reach `requireAuth` | All 4 protected routes return `401` |
| 2 | `POST /api/eval/token` passes through `evalTokenLimiter` | Response includes `RateLimit-Limit: 20`, `RateLimit-Remaining: 19`, `RateLimit-Reset: 60` |
| 3 | User 2 requests `GET` and `POST /cancel` on User 1's order | Both return `404` |
| 4 | User 1 attempts wallet checkout with ₹0 balance, tops up ₹1,000, and resubmits the same `confirmationId` | First attempt returns `409 INSUFFICIENT_WALLET_BALANCE` without consuming ticket; retry returns `201` with masked top-up label `UPI · au***@okaxis` |

#### Conclusion
**Fix Verified** - Unauthenticated and cross-user requests are blocked, rate limits are active on sensitive routes, and failed wallet balance checks preserve the user's preview ticket.
