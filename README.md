# Ranco Dental Clinic

Single-page marketing site for Ranco Dental Clinic (Noida Sector 141), built with Next.js.

## Tech stack

- [Next.js](https://nextjs.org) 16 (App Router) + React 19 + TypeScript
- [Tailwind CSS](https://tailwindcss.com) 4
- Self-hosted fonts via `next/font` (Figtree + Noto Sans)

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the site.

## Scripts

- `npm run dev` — start the local dev server
- `npm run build` — production build
- `npm run start` — serve the production build
- `npm run lint` — run ESLint

## Project structure

- `src/app` — routes, layout, global styles
- `src/components` — page sections (Header, Hero, Services, Testimonials, Footer, etc.)
- `src/lib/data.ts` — all site content (clinic info, services, doctors, testimonials, FAQ)
- `public/images` — site imagery

## Content

Clinic details, services, doctor profiles, testimonials, and FAQ copy all live in a single
typed file: `src/lib/data.ts`. Update content there rather than hunting through components.

## Server-side tracking

WhatsApp, call and directions clicks are sent server-side to GA4 (Measurement Protocol), so they're counted
even when ad blockers stop browser tags.

- `src/components/CtaClickTracker.tsx` — one click listener for every `tel:` / WhatsApp / Google Maps link;
  beacons the click to `/api/track/`. Click location comes from the nearest
  `data-cta-location`, `<header>`, `<footer>` or `<section id>`.
- `src/app/api/track/route.ts` — validates the click (same-origin only, three event types, no bots)
  and forwards it.
- `src/lib/server-tracking.ts` — builds the GA4 request. The visitor's `_ga` / `_ga_<stream>`
  cookies (set by the GA4 tag in GTM) tie each click to their session and traffic source.

| Click      | GA4 event    |
| ---------- | ------------ |
| WhatsApp   | `whatsapp`   |
| Call       | `phone_call` |
| Directions | `direction`  |

**Appointment form leads go through GTM, not the server.** Once the Google Sheet confirms a lead,
`src/components/AppointmentWidget.tsx` pushes this to the dataLayer (never the name or phone):

```js
{ event: "generate_lead", lead_source: "appointment_form", service: "<chosen service>" }
```

GTM sends it on to GA4 and Google Ads. Invalid, bot and failed submissions push nothing.

Each event carries `cta_location`, `page_location` and `tracking_source: "server"`.

**Setup:** copy `.env.example` to `.env.local` and fill in `GA4_API_SECRET`; set
`GA4_MEASUREMENT_ID` and `GA4_API_SECRET` on the host. Without the secret, nothing is sent
(the server logs `[track] GA4 skipped` once). Set `TRACKING_DEBUG=1` locally to log payloads and
validate GA4 hits without recording them.

**AWS Amplify:** environment variables set in the Amplify console are only visible during the
build, not to the server at runtime. The build spec must write them into `.env.production` before
`npm run build`:

```yaml
build:
  commands:
    - env | grep -E '^(GA4_MEASUREMENT_ID|GA4_API_SECRET)=' >> .env.production
    - npm run build
```

**GTM:** the GA4 `whatsapp`, `phone_call` and `direction` event tags in GTM must stay paused, or GA4 counts
each click twice. Google Ads conversion tags stay in GTM.
