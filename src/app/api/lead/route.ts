/**
 * Appointment form endpoint.
 * Validates the lead, drops bot submissions, then forwards it to the Google Apps Script
 * web app, which appends a row to the Sheet and sends the notification email.
 * The script URL and shared secret stay server-side (see .env.local).
 */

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
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(request: Request) {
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

    return Response.json({ ok: true });
  } catch (err) {
    console.error("[lead] Could not reach Apps Script", err);
    return Response.json({ ok: false, error: "upstream" }, { status: 502 });
  }
}
