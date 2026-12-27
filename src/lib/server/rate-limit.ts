/**
 * Slows down heavy use of the paid model. Counts live in memory, so each server
 * instance keeps its own and a deploy resets them: this is a brake, not a
 * spending cap. Set the cap in the model provider's dashboard.
 *
 * It counts model calls, not requests: a long document takes several.
 */
const WINDOW_MS = 10 * 60 * 1000;
const PER_CLIENT = 40;
const PER_INSTANCE = 300;

let windowStart = 0;
let total = 0;
const perClient = new Map<string, number>();

/** Books this many model calls, and says whether they may go ahead. */
export function allowModelCalls(request: Request, calls: number, now = Date.now()): boolean {
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    total = 0;
    perClient.clear();
  }

  // Vercel sets this header itself, so a caller there can't pick their own.
  const client =
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const used = perClient.get(client) ?? 0;
  if (used + calls > PER_CLIENT || total + calls > PER_INSTANCE) return false;

  perClient.set(client, used + calls);
  total += calls;
  return true;
}
