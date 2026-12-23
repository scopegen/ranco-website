import type { NextRequest } from "next/server";
import { ga4SessionCookieName, sendCtaClickToGa4, type CtaEvent } from "@/lib/server-tracking";

// Receives WhatsApp / call / directions clicks from CtaClickTracker (sent with
// navigator.sendBeacon) and forwards them to GA4 server-side.
// Always answers 204 to the browser: tracking must never affect the visitor.

const ALLOWED_EVENTS = new Set<CtaEvent>(["whatsapp", "phone_call", "direction"]);
const SITE_HOSTS = new Set(["rancodental.com", "www.rancodental.com"]);
const MAX_BODY_BYTES = 4096;
const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit/i;

const noContent = () => new Response(null, { status: 204 });

// Missing GA4 env vars are reported once per server instance, so a hosting
// misconfiguration shows up in the logs instead of silently dropping clicks.
let warnedMissingConfig = false;

function requestHost(request: NextRequest): string | undefined {
  return (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.split(":")[0];
}

/** Rejects cross-site posts so other sites can't inject events. */
function isSameSite(request: NextRequest): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";
  // Older browsers without Sec-Fetch-*: fall back to the Origin header.
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname;
    return SITE_HOSTS.has(host) || host === requestHost(request);
  } catch {
    return false;
  }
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

function str(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;
}

export async function POST(request: NextRequest) {
  if (!isSameSite(request)) return new Response(null, { status: 403 });

  const userAgent = request.headers.get("user-agent") ?? undefined;
  if (userAgent && BOT_UA.test(userAgent)) return noContent();

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }

  const event = body.event as CtaEvent;
  const eventId = str(body.event_id, 64);
  const pageLocation = str(body.page_location, 1000);
  if (!ALLOWED_EVENTS.has(event) || !eventId || !/^[\w-]+$/.test(eventId) || !pageLocation) {
    return new Response(null, { status: 400 });
  }

  const sessionCookie = ga4SessionCookieName();
  const result = await sendCtaClickToGa4({
    event,
    eventId,
    ctaLocation: (str(body.cta_location, 40) ?? "unknown").replace(/[^\w-]/g, "_"),
    pageLocation,
    pageReferrer: str(body.page_referrer, 1000),
    pageTitle: str(body.page_title, 200),
    language: str(body.language, 20)?.toLowerCase(),
    screenResolution: str(body.screen_resolution, 20),
    ip: clientIp(request),
    userAgent,
    cookies: {
      ga: request.cookies.get("_ga")?.value,
      gaSession: sessionCookie ? request.cookies.get(sessionCookie)?.value : undefined,
    },
  });

  if (result.skipped) {
    if (!warnedMissingConfig) {
      warnedMissingConfig = true;
      console.warn(`[track] GA4 skipped: ${result.skipped}`);
    }
  } else if (!result.ok) {
    console.error(`[track] GA4 failed for ${event}: ${result.detail}`);
  } else if (process.env.TRACKING_DEBUG === "1") {
    console.log(`[track] GA4 ok for ${event} (${result.detail})`);
  }

  return noContent();
}
