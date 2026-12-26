// Server-side forwarding of events to GA4 via the Measurement Protocol.
// Only imported by the route handlers under src/app/api/ — never import this
// from a client component, it reads the GA4 API secret.

import type { NextRequest } from "next/server";

export type CtaEvent = "whatsapp" | "phone_call" | "direction";

/** The visitor and page an event belongs to; shared by every GA4 event we send. */
export type Ga4Context = {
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

export type TrackContext = Ga4Context & {
  event: CtaEvent;
  eventId: string;
  ctaLocation: string;
};

type Ga4Params = Record<string, string | number | undefined>;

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

/** Visitor IP as seen by CloudFront / the proxy in front of Next. */
function clientIp(request: NextRequest): string | undefined {
  const viewer = request.headers.get("cloudfront-viewer-address"); // "ip:port", also for IPv6
  const ip =
    (viewer?.includes(":") ? viewer.slice(0, viewer.lastIndexOf(":")) : undefined) ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    undefined;
  // Loopback addresses (local dev) are useless to GA4.
  if (!ip || ip === "::1" || ip.startsWith("127.") || ip === "::ffff:127.0.0.1") return undefined;
  return ip;
}

/**
 * What GA4 needs to know about the visitor, read from their request: the `_ga` /
 * `_ga_<stream>` cookies (to join their session and traffic source), IP and user agent.
 */
export function visitorFromRequest(request: NextRequest): Pick<Ga4Context, "ip" | "userAgent" | "cookies"> {
  const sessionCookie = ga4SessionCookieName();
  return {
    ip: clientIp(request),
    userAgent: request.headers.get("user-agent") ?? undefined,
    cookies: {
      ga: request.cookies.get("_ga")?.value,
      gaSession: sessionCookie ? request.cookies.get(sessionCookie)?.value : undefined,
    },
  };
}

/** WhatsApp / call / directions click. */
export function sendCtaClickToGa4(ctx: TrackContext): Promise<SendResult> {
  return sendGa4Event(ctx.event, { cta_location: ctx.ctaLocation, event_id: ctx.eventId }, ctx);
}

/** Sends one event to GA4. Never throws: failures come back as { ok: false }. */
export async function sendGa4Event(name: string, params: Ga4Params, ctx: Ga4Context): Promise<SendResult> {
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
        name,
        params: {
          // session_id + engagement_time_msec tie the event to the visitor's
          // current session so it inherits the session's traffic source.
          ...(sessionId ? { session_id: sessionId } : {}),
          engagement_time_msec: 100,
          page_location: ctx.pageLocation,
          page_referrer: ctx.pageReferrer,
          page_title: ctx.pageTitle,
          ...params,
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
      console.log("[ga4] payload", JSON.stringify(payload));
      console.log("[ga4] validation", text);
    }
    // GA4 returns 2xx even for bad payloads; validation only via debug endpoint.
    return { ok: res.ok, detail: `HTTP ${res.status}` };
  } catch (err) {
    // Network error or timeout — never let it reach the visitor.
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}
