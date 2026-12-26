"use client";

import { useCallback, useEffect, useId, useRef, useState, type SubmitEvent, type ReactNode } from "react";
import { clinic, services } from "@/lib/data";

const AUTO_OPEN_DELAY_MS = 2000;
/** Once a visitor closes the form, don't auto-pop it again for the rest of their browser session. */
const DISMISSED_KEY = "ranco-booking-dismissed";

const serviceOptions = [
  ...services.map((s) => s.name),
  "Braces & Aligners",
  "General Check-up",
  "Other",
];

type Lead = { name: string; phone: string; service: string; company: string };
type Status = "idle" | "submitting" | "success";
type Errors = { name?: string; phone?: string };

function validate(name: string, phone: string): Errors {
  const errors: Errors = {};
  if (name.trim().length < 2) errors.name = "Please enter your name";
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = "Enter a valid 10-digit mobile number";
  return errors;
}

/**
 * Cleans what's typed or pasted into the phone box down to the 10-digit mobile number.
 * A pasted "+91 98765 43210", "919876543210" or "09876543210" becomes "9876543210"
 * instead of being cut off at the first 10 digits (which kept the wrong number).
 */
function toMobileDigits(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.length > 10 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length > 10 && digits.startsWith("0")) digits = digits.slice(1);
  return digits.slice(0, 10);
}

/**
 * Sends the lead to our own /api/lead/ route, which forwards it to the Google Sheet
 * and triggers the email notification. Throws if it wasn't stored.
 */
async function submitLead(lead: Lead): Promise<void> {
  const res = await fetch("/api/lead/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...lead,
      page: window.location.href,
      // Context for the server-side GA4 generate_lead event only.
      page_title: document.title,
      page_referrer: document.referrer || undefined,
      language: navigator.language,
      screen_resolution: `${window.screen.width}x${window.screen.height}`,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
  if (!res.ok || !data.ok) throw new Error("Lead submission failed");

  // Push a GTM event for conversion tracking. Only the service is sent, never name/phone.
  const w = window as unknown as { dataLayer?: Record<string, unknown>[] };
  w.dataLayer?.push({ event: "appointment_form_submit", service: lead.service || "Not specified" });
}

function readDismissed() {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed() {
  try {
    sessionStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    /* storage unavailable (private mode). Ignore. */
  }
}

/* ---------- icons ---------- */

function CalendarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
      <path d="M3.5 10h17M8 3v4M16 3v4" strokeLinecap="round" />
      <path d="m9.5 15 1.8 1.8 3.4-3.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
    </svg>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ArrowIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M5 12h14m-5-5 5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className={className} aria-hidden>
      <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <path d="M12 3 5 6v5.5c0 4.3 3 8 7 9.5 4-1.5 7-5.2 7-9.5V6l-7-3Z" strokeLinejoin="round" />
    </svg>
  );
}

/* ---------- field primitives ---------- */

function Field({
  id,
  label,
  required,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--color-teal-dark)]"
      >
        {label}
        {required ? <span className="ml-0.5 text-[var(--color-teal)]">*</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-[12.5px] font-medium text-red-500">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function inputClass(hasError: boolean) {
  return [
    "h-12 w-full rounded-xl border bg-[var(--color-tint)]/70 px-4 text-[16px] text-[var(--color-navy)]",
    "placeholder:text-[#93a9b4] outline-none transition-[background-color,border-color,box-shadow] duration-200",
    "focus:bg-white focus:border-[var(--color-teal)] focus:ring-4 focus:ring-[var(--color-teal)]/15",
    hasError ? "border-red-400 bg-red-50/60" : "border-transparent hover:border-[var(--color-teal)]/30",
  ].join(" ");
}

/* ---------- widget ---------- */

export default function AppointmentWidget() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [service, setService] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [attempted, setAttempted] = useState(false);
  const [submitError, setSubmitError] = useState(false);
  const [company, setCompany] = useState(""); // honeypot

  const uid = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const ids = {
    panel: `${uid}-panel`,
    title: `${uid}-title`,
    name: `${uid}-name`,
    phone: `${uid}-phone`,
    service: `${uid}-service`,
  };

  // Auto-open once, 2s after the site loads (skipped if already dismissed this session).
  // Doesn't move focus, so the mobile keyboard won't pop up unprompted.
  useEffect(() => {
    if (readDismissed()) return;
    const timer = setTimeout(() => setOpen(true), AUTO_OPEN_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const close = useCallback(() => {
    const focusWasInside = panelRef.current?.contains(document.activeElement);
    setOpen(false);
    writeDismissed();
    if (focusWasInside) bubbleRef.current?.focus();
    // After a successful submit, reset to a fresh form once the close animation ends.
    if (status === "success") {
      setTimeout(() => {
        setStatus("idle");
        setName("");
        setPhone("");
        setService("");
        setErrors({});
        setAttempted(false);
        setSubmitError(false);
      }, 300);
    }
  }, [status]);

  const openFromBubble = () => {
    setOpen(true);
    setTimeout(() => nameRef.current?.focus(), 200);
  };

  // Esc closes the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  const onSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAttempted(true);
    const found = validate(name, phone);
    setErrors(found);
    if (found.name) return nameRef.current?.focus();
    if (found.phone) return document.getElementById(ids.phone)?.focus();

    setStatus("submitting");
    setSubmitError(false);
    try {
      await submitLead({ name: name.trim(), phone, service, company });
      setStatus("success");
      writeDismissed();
    } catch {
      setStatus("idle");
      setSubmitError(true);
    }
  };

  // Once the user has tried to submit, re-validate live as they type.
  const revalidate = (nextName: string, nextPhone: string) => {
    if (attempted) setErrors(validate(nextName, nextPhone));
  };

  const firstName = name.trim().split(/\s+/)[0];

  return (
    <>
      {/* ---------- Form panel ---------- */}
      <div
        ref={panelRef}
        id={ids.panel}
        role="dialog"
        aria-modal="false"
        aria-labelledby={ids.title}
        inert={!open}
        className={[
          "fixed inset-x-3 bottom-[calc(60px+env(safe-area-inset-bottom))] z-[60] origin-bottom-left",
          "sm:inset-x-auto sm:bottom-5 sm:left-5 sm:w-[380px]",
          "transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
          open ? "translate-y-0 scale-100 opacity-100" : "pointer-events-none translate-y-6 scale-95 opacity-0",
        ].join(" ")}
      >
        <div className="max-h-[calc(100dvh-90px)] overflow-y-auto overscroll-contain rounded-[26px] bg-white shadow-[0_30px_70px_-15px_rgba(4,53,82,0.5)] ring-1 ring-[var(--color-navy)]/5">
          {/* Header band */}
          <div className="relative overflow-hidden bg-[var(--color-navy)] px-6 pb-6 pt-5">
            <div
              aria-hidden
              className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[var(--color-teal)]/30 blur-3xl"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute -bottom-24 -left-10 h-48 w-48 rounded-full bg-[var(--color-sky)]/15 blur-3xl"
            />

            <button
              type="button"
              onClick={close}
              aria-label="Close appointment form"
              className="absolute right-3.5 top-3.5 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 backdrop-blur transition hover:rotate-90 hover:bg-white/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sky)]"
            >
              <CloseIcon className="h-4 w-4" />
            </button>

            <div className="relative">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--color-sky)]">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inset-0 rounded-full bg-[var(--color-sky)] animate-[whatsapp-pulse_1.8s_ease-out_infinite]" />
                  <span className="relative h-1.5 w-1.5 rounded-full bg-[var(--color-sky)]" />
                </span>
                Quick Callback
              </span>
              <h2 id={ids.title} className="mt-3 text-[25px] font-bold leading-[1.15] text-white">
                Book Your <span className="text-[var(--color-sky)]">Visit</span>
              </h2>
              <p className="mt-1.5 max-w-[290px] text-[13.5px] leading-[1.55] text-[var(--color-muted-navy)]">
                Share your details and our team will call you back to confirm a slot.
              </p>
            </div>
          </div>

          {status === "success" ? (
            /* ---------- Success state ---------- */
            <div role="status" className="flex flex-col items-center px-6 pb-7 pt-7 text-center">
              <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-[var(--color-tint)]">
                <span className="absolute inset-0 rounded-full bg-[var(--color-teal)]/20 animate-[whatsapp-pulse_2s_ease-out_infinite]" />
                <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-[var(--color-teal)] text-white shadow-[0_10px_20px_-6px_rgba(12,185,211,0.8)]">
                  <CheckIcon className="h-6 w-6" />
                </span>
              </span>
              <h3 className="mt-5 text-[21px] font-bold text-[var(--color-navy)]">Thank you, {firstName}!</h3>
              <p className="mt-2 text-[14px] leading-[1.6] text-[var(--color-ink)]">
                We&apos;ve received your request{service ? <> for <strong className="font-semibold text-[var(--color-navy)]">{service}</strong></> : null}.
                Our team will call you on <span className="whitespace-nowrap font-semibold text-[var(--color-navy)]">+91 {phone}</span> shortly.
              </p>
              <a
                href={clinic.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 text-[13px] font-semibold text-[var(--color-teal-dark)] underline-offset-4 hover:underline"
              >
                Need it sooner? Chat on WhatsApp →
              </a>
            </div>
          ) : (
            /* ---------- Form ---------- */
            <form noValidate onSubmit={onSubmit} className="space-y-4 px-6 pb-6 pt-5">
              {/* Honeypot: invisible to people, tempting to bots. Leave empty. */}
              <div aria-hidden className="sr-only">
                <label>
                  Company
                  <input
                    type="text"
                    name="company"
                    tabIndex={-1}
                    autoComplete="off"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </label>
              </div>

              <Field id={ids.name} label="Full name" required error={errors.name}>
                <input
                  ref={nameRef}
                  id={ids.name}
                  name="name"
                  type="text"
                  autoComplete="name"
                  placeholder="Your full name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    revalidate(e.target.value, phone);
                  }}
                  aria-required="true"
                  aria-invalid={!!errors.name}
                  aria-describedby={errors.name ? `${ids.name}-error` : undefined}
                  className={inputClass(!!errors.name)}
                />
              </Field>

              <Field id={ids.phone} label="Phone number" required error={errors.phone}>
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center gap-2.5 text-[15px] font-semibold text-[var(--color-navy)]">
                    +91
                    <span className="h-5 w-px bg-[var(--color-navy)]/15" />
                  </span>
                  <input
                    id={ids.phone}
                    name="phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    placeholder="98765 43210"
                    value={phone}
                    onChange={(e) => {
                      const digits = toMobileDigits(e.target.value);
                      setPhone(digits);
                      revalidate(name, digits);
                    }}
                    aria-required="true"
                    aria-invalid={!!errors.phone}
                    aria-describedby={errors.phone ? `${ids.phone}-error` : undefined}
                    className={`${inputClass(!!errors.phone)} pl-[66px] tracking-wide`}
                  />
                </div>
              </Field>

              <Field id={ids.service} label="Service">
                <div className="relative">
                  <select
                    id={ids.service}
                    name="service"
                    value={service}
                    onChange={(e) => setService(e.target.value)}
                    className={`${inputClass(false)} cursor-pointer appearance-none pr-11 ${service ? "" : "text-[#93a9b4]"}`}
                  >
                    <option value="">Select a service</option>
                    {serviceOptions.map((opt) => (
                      <option key={opt} value={opt} className="text-[var(--color-navy)]">
                        {opt}
                      </option>
                    ))}
                  </select>
                  <ChevronIcon className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-teal-dark)]" />
                </div>
              </Field>

              <button
                type="submit"
                disabled={status === "submitting"}
                className="group mt-2 flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[var(--color-teal)] to-[#0a9fc0] text-[15.5px] font-semibold text-white shadow-[0_14px_28px_-10px_rgba(12,185,211,0.85)] transition hover:shadow-[0_18px_34px_-10px_rgba(12,185,211,0.95)] hover:brightness-105 active:scale-[0.99] disabled:cursor-wait disabled:opacity-80 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--color-teal)]/30"
              >
                {status === "submitting" ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                    Sending…
                  </>
                ) : (
                  <>
                    Request a Callback
                    <ArrowIcon className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </>
                )}
              </button>

              {submitError ? (
                <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-center text-[13px] leading-[1.5] text-red-600">
                  Couldn&apos;t send your request. Please try again, or{" "}
                  <a href={clinic.phoneHref} className="font-semibold underline underline-offset-2">call</a> /{" "}
                  <a href={clinic.whatsappHref} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">WhatsApp</a> us.
                </p>
              ) : null}

              <p className="flex items-center justify-center gap-1.5 text-[12px] text-[#7d939e]">
                <ShieldIcon className="h-3.5 w-3.5 text-[var(--color-teal)]" />
                Your details stay private · Open {clinic.hours}
              </p>
            </form>
          )}
        </div>
      </div>

      {/* ---------- Launcher bubble (bottom-left) ---------- */}
      <button
        ref={bubbleRef}
        type="button"
        onClick={openFromBubble}
        aria-label="Book an appointment"
        aria-expanded={open}
        aria-controls={ids.panel}
        tabIndex={open ? -1 : 0}
        className={[
          "group fixed bottom-[calc(60px+env(safe-area-inset-bottom))] left-3 z-[60] flex items-center gap-3 rounded-full",
          "bg-[var(--color-navy)] p-1.5 text-white shadow-[0_14px_30px_-8px_rgba(4,53,82,0.6)] ring-1 ring-white/10",
          "sm:bottom-5 sm:left-5 sm:pr-5",
          "transition-[opacity,transform] duration-300 ease-out hover:-translate-y-0.5",
          "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--color-teal)]/40",
          open ? "pointer-events-none scale-75 opacity-0" : "scale-100 opacity-100",
        ].join(" ")}
      >
        <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-[var(--color-teal)] sm:h-12 sm:w-12">
          <span
            aria-hidden
            className="absolute inset-0 rounded-full bg-[var(--color-teal)] animate-[whatsapp-pulse_2.4s_ease-out_infinite]"
          />
          <CalendarIcon className="relative h-[22px] w-[22px]" />
        </span>
        <span className="hidden flex-col items-start leading-tight sm:flex">
          <span className="text-[14.5px] font-semibold">Book a Visit</span>
          <span className="text-[11.5px] text-[var(--color-muted-navy)]">We&apos;ll call you back</span>
        </span>
      </button>
    </>
  );
}
