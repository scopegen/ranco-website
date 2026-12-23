"use client";

import { useEffect } from "react";

// One document-level listener catches every WhatsApp / call / directions link
// on the site (header, hero, sticky bar, footer, …) — no per-button wiring needed.
// Each click is beaconed to /api/track/, which forwards it to GA4.
//
// Click location comes from the nearest [data-cta-location], <header>,
// <footer> or <section id>, in that order.

type CtaEvent = "whatsapp" | "phone_call" | "direction";

const ENDPOINT = "/api/track/"; // trailing slash: next.config has trailingSlash: true
const REPEAT_WINDOW_MS = 1000;

// Google Maps links: maps.app.goo.gl/x, goo.gl/maps/x, maps.google.com, google.co.in/maps/x
function isMapsLink(url: URL): boolean {
  const host = url.hostname;
  if (host === "maps.app.goo.gl" || host.startsWith("maps.google.")) return true;
  if (host === "goo.gl") return url.pathname.startsWith("/maps");
  return /^(www\.)?google\.[a-z.]+$/.test(host) && url.pathname.startsWith("/maps");
}

function ctaEventFor(anchor: HTMLAnchorElement): CtaEvent | null {
  const href = anchor.href;
  if (href.startsWith("tel:")) return "phone_call";
  try {
    const url = new URL(href);
    const host = url.hostname;
    if (host === "wa.me" || host === "whatsapp.com" || host.endsWith(".whatsapp.com")) return "whatsapp";
    if (isMapsLink(url)) return "direction";
  } catch {
    // not a URL we care about
  }
  return null;
}

function ctaLocationFor(el: Element): string {
  const tagged = el.closest<HTMLElement>("[data-cta-location]");
  if (tagged?.dataset.ctaLocation) return tagged.dataset.ctaLocation;
  if (el.closest("header")) return "header";
  if (el.closest("footer")) return "footer";
  return el.closest("section[id]")?.id || "page";
}

function newEventId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function send(payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  // sendBeacon survives the page navigating away to WhatsApp / the dialer.
  // A plain string goes as text/plain, which every browser allows for
  // beacons (some throw on application/json); the server parses it as JSON.
  let queued = false;
  try {
    queued = typeof navigator.sendBeacon === "function" && navigator.sendBeacon(ENDPOINT, body);
  } catch {
    queued = false;
  }
  if (!queued) {
    fetch(ENDPOINT, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => {});
  }
}

export default function CtaClickTracker() {
  useEffect(() => {
    const lastSent: Partial<Record<CtaEvent, number>> = {};

    function onClick(e: MouseEvent) {
      if (e.type === "auxclick" && e.button !== 1) return; // middle-click only, not right-click
      if (!(e.target instanceof Element)) return;
      const anchor = e.target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const event = ctaEventFor(anchor);
      if (!event) return;

      // Ignore accidental double-taps on the same kind of CTA.
      const now = Date.now();
      if (now - (lastSent[event] ?? 0) < REPEAT_WINDOW_MS) return;
      lastSent[event] = now;

      send({
        event,
        event_id: newEventId(),
        cta_location: ctaLocationFor(anchor),
        page_location: window.location.href,
        page_referrer: document.referrer || undefined,
        page_title: document.title,
        language: navigator.language,
        screen_resolution: `${window.screen.width}x${window.screen.height}`,
      });
    }

    // Capture phase so we see the click even if a component stops propagation;
    // auxclick covers middle-click "open in new tab".
    document.addEventListener("click", onClick, { capture: true });
    document.addEventListener("auxclick", onClick, { capture: true });
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      document.removeEventListener("auxclick", onClick, { capture: true });
    };
  }, []);

  return null;
}
