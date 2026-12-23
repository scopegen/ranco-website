// Server-side forwarding of CTA clicks to GA4 via the Measurement Protocol.
// Only imported by src/app/api/track/route.ts — never import this from a
// client component, it reads the GA4 API secret.

export type CtaEvent = "whatsapp" | "phone_call" | "direction";

export type TrackContext = {
  event: CtaEvent;
  eventId: string;
  ctaLocation: string;
  pageLocation: string;
  pageReferrer?: string;
  pageTitle?: string;
  language?: string;
  screenResolution?: string;
  ip?: string;
  userAgent?: string;
  cookies: {
    ga?: string; // _ga
    gaSession?: string; // _ga_<STREAM>
  };
};

export type SendResult = { ok: boolean; skipped?: string; detail?: string };

const TIMEOUT_MS = 4000;
const debug = () => process.env.TRACKING_DEBUG === "1";

/** `_ga` = "GA1.1.123456789.1700000000" → "123456789.1700000000" */
function clientIdFromGaCookie(value?: string): string | undefined {
  if (!value) return undefined;
  const parts = value.split(".");
  if (parts.length < 4) return undefined;
  return parts.slice(-2).join(".");
}

/**
 * Session id from the `_ga_<STREAM>` cookie. Handles both formats:
 *   GS1.1.1700000000.3.1.1700000100.0.0.0   → 1700000000
 *   GS2.1.s1700000000$o3$g1$t1700000100$j0… → 1700000000
 */
function sessionIdFromGaSessionCookie(value?: string): string | undefined {
  if (!value) return undefined;
  if (value.startsWith("GS1.")) return value.split(".")[2] || undefined;
  if (value.startsWith("GS2.")) {
    const payload = value.split(".").slice(2).join(".");
    const s = payload.split("$").find((p) => p.startsWith("s"));
    return s ? s.slice(1) : undefined;
  }
  return undefined;
}

/** Fallback when GA4 hasn't set `_ga` (e.g. blocked): same shape GA4 uses. */
function randomClientId(): string {
  const rand = Math.floor(Math.random() * 2_147_483_647);
  return `${rand}.${Math.floor(Date.now() / 1000)}`;
}

function deviceCategory(userAgent?: string): "mobile" | "tablet" | "desktop" | undefined {
  if (!userAgent) return undefined;
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(userAgent)) return "tablet";
  if (/Mobi|iPhone|Android/i.test(userAgent)) return "mobile";
  return "desktop";
}

export function ga4SessionCookieName(): string | undefined {
  const id = process.env.GA4_MEASUREMENT_ID;
  return id ? `_ga_${id.replace(/^G-/, "")}` : undefined;
}

export async function sendCtaClickToGa4(ctx: TrackContext): Promise<SendResult> {
  const measurementId = process.env.GA4_MEASUREMENT_ID;
  const apiSecret = process.env.GA4_API_SECRET;
  if (!measurementId || !apiSecret) {
    return { ok: false, skipped: "GA4_MEASUREMENT_ID / GA4_API_SECRET not set" };
  }

  const sessionId = sessionIdFromGaSessionCookie(ctx.cookies.gaSession);
  const payload = {
    client_id: clientIdFromGaCookie(ctx.cookies.ga) ?? randomClientId(),
    ...(ctx.ip ? { ip_override: ctx.ip } : {}),
    device: {
      category: deviceCategory(ctx.userAgent),
      language: ctx.language,
      screen_resolution: ctx.screenResolution,
    },
    events: [
      {
        name: ctx.event,
        params: {
          // session_id + engagement_time_msec tie the event to the visitor's
          // current session so it inherits the session's traffic source.
          ...(sessionId ? { session_id: sessionId } : {}),
          engagement_time_msec: 100,
          cta_location: ctx.ctaLocation,
          page_location: ctx.pageLocation,
          page_referrer: ctx.pageReferrer,
          page_title: ctx.pageTitle,
          event_id: ctx.eventId,
          tracking_source: "server",
        },
      },
    ],
  };

  // TRACKING_DEBUG=1 sends to GA4's validation endpoint instead (nothing is
  // recorded) and logs what GA4 thinks of the payload.
  const base = debug()
    ? "https://www.google-analytics.com/debug/mp/collect"
    : "https://www.google-analytics.com/mp/collect";
  const url = `${base}?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(apiSecret)}`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (debug()) {
      const text = await res.text();
      console.log("[track] GA4 payload", JSON.stringify(payload));
      console.log("[track] GA4 validation", text);
    }
    // GA4 returns 2xx even for bad payloads; validation only via debug endpoint.
    return { ok: res.ok, detail: `HTTP ${res.status}` };
  } catch (err) {
    // Network error or timeout — never let it reach the visitor.
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}
