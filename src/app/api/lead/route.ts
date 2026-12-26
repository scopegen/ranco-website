/**
 * Appointment form endpoint.
 * Validates the lead, drops bot submissions, then forwards it to the Google Apps Script
 * web app, which appends a row to the Sheet and sends the notification email.
 * Once the lead is stored, a `generate_lead` event goes to GA4 (server-side).
 * The script URL and shared secret stay server-side (see .env.local).
 */

import type { NextRequest } from "next/server";
import { sendGa4Event, visitorFromRequest } from "@/lib/server-tracking";

const MAX_NAME = 80;
const MAX_SERVICE = 80;
const MAX_PAGE = 300;

type Body = {
  name?: unknown;
  phone?: unknown;
  service?: unknown;
  page?: unknown;
  /** Honeypot: hidden from people; bots tend to fill it in. */
  company?: unknown;
  /** Context for the GA4 event only; never forwarded to the Sheet. */
  page_title?: unknown;
  page_referrer?: unknown;
  language?: unknown;
  screen_resolution?: unknown;
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Missing GA4 env vars are reported once per server instance, not on every lead.
let warnedMissingGa4 = false;

/**
 * Records the stored lead in GA4 as `generate_lead`. Only the service is sent:
 * never the visitor's name or phone (GA4 forbids personal data).
 * Never throws, so tracking can't turn a saved lead into an error for the visitor.
 */
async function reportLeadToGa4(request: NextRequest, body: Body, service: string, page: string) {
  try {
    const result = await sendGa4Event(
      "generate_lead",
      { lead_source: "appointment_form", service: service || "Not specified", event_id: crypto.randomUUID() },
      {
        pageLocation: page || request.headers.get("referer") || "https://rancodental.com/",
        pageReferrer: str(body.page_referrer, 1000) || undefined,
        pageTitle: str(body.page_title, 200) || undefined,
        language: str(body.language, 20).toLowerCase() || undefined,
        screenResolution: str(body.screen_resolution, 20) || undefined,
        ...visitorFromRequest(request),
      },
    );
    if (result.skipped) {
      if (!warnedMissingGa4) {
        warnedMissingGa4 = true;
        console.warn(`[lead] GA4 skipped: ${result.skipped}`);
      }
    } else if (!result.ok) {
      console.error(`[lead] GA4 generate_lead failed: ${result.detail}`);
    } else if (process.env.TRACKING_DEBUG === "1") {
      console.log(`[lead] GA4 generate_lead ok (${result.detail})`);
    }
  } catch (err) {
    console.error("[lead] GA4 generate_lead failed", err);
  }
}

export async function POST(request: NextRequest) {
  const scriptUrl = process.env.GOOGLE_SCRIPT_URL;
  const secret = process.env.LEAD_FORM_SECRET;
  if (!scriptUrl || !secret) {
    console.error("[lead] GOOGLE_SCRIPT_URL or LEAD_FORM_SECRET is not set");
    return Response.json({ ok: false, error: "not_configured" }, { status: 500 });
  }

  let body: Body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }

  // Bot filled the hidden field: pretend success so it doesn't retry, but store nothing.
  if (str(body.company, 200)) {
    return Response.json({ ok: true });
  }

  const name = str(body.name, MAX_NAME);
  const phone = str(body.phone, 20).replace(/\D/g, "");
  const service = str(body.service, MAX_SERVICE);
  const page = str(body.page, MAX_PAGE);

  if (name.length < 2 || !/^[6-9]\d{9}$/.test(phone)) {
    return Response.json({ ok: false, error: "invalid" }, { status: 422 });
  }

  try {
    const res = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, name, phone, service, page }),
      redirect: "follow", // Apps Script answers via a redirect to googleusercontent.com
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });

    const text = await res.text();
    let result: { ok?: boolean; error?: string } = {};
    try {
      result = JSON.parse(text);
    } catch {
      // An HTML page instead of JSON usually means a wrong URL or access not set to "Anyone".
      console.error("[lead] Apps Script returned non-JSON", res.status, text.slice(0, 200));
    }

    if (!res.ok || !result.ok) {
      console.error("[lead] Apps Script rejected the lead", res.status, result.error ?? "");
      return Response.json({ ok: false, error: "upstream" }, { status: 502 });
    }
  } catch (err) {
    console.error("[lead] Could not reach Apps Script", err);
    return Response.json({ ok: false, error: "upstream" }, { status: 502 });
  }

  // The lead is in the Sheet: count it in GA4. Only real, stored leads get here;
  // invalid, bot and failed submissions returned above.
  await reportLeadToGa4(request, body, service, page);
  return Response.json({ ok: true });
}
