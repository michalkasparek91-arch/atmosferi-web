# Atmosferi: first-party guide → enquiry attribution
Date: 2026-11-29
Scope: website `/guides`, individual Article pages, commercial service pages, `start.html`, `contact.html`.

## Why

Google Search Console measures search impressions and clicks, but a search click is **not** a customer enquiry. Atmosferi already accepts actual enquiries through the `atmosferi-submit-inquiry` Supabase Edge Function and stores them in `public.project_briefs`. The Edge Function already stores `body.details` as JSON; no schema or function deployment is needed.

This change records a **coarse route category** only when someone actually submits a form. It does not fire analytics requests or save page-view/click events. No new cookies, `localStorage`, `sessionStorage`, third-party pixels, raw referrers, full history, email addresses or free-form URL values are used for attribution.

## Flow

1. On `/guides`, JavaScript adds an allowed `?via=guides_digital`, `guides_visualisation`, `guides_development`, or `guides_technical` to an existing category-to-service link. The static HTML stays an ordinary link to the clean service URL for search crawlers and visitors with JavaScript disabled.
2. The direct hub CTA opens `contact.html?via=guides_hub`, preserving the visitor's displayed language when JS is enabled.
3. On actual authored `Article` pages (detected by JSON-LD), `assets/site.js` adds `?via=guide_article` to **same-origin** commercial service links and direct `start.html` / `contact.html` links.
4. Commercial service pages carry an allowed `via` code forward through **same-origin** enquiry links. A static visualisation service also presets `from=viz` for `start.html` if no other choice was encoded.
5. The existing `start.html` / `contact.html` handlers include the allowlisted value in the existing `details.via` field. The Edge Function stores this field **only after a valid enquiry**; it does not send attribution by itself.

Allowed categories: `guides_hub`, `guides_digital`, `guides_visualisation`, `guides_development`, `guides_technical`, `guide_article`.

URL parameters are treated as user-controlled hints, **not authoritative analytics**, and can be copied or modified by visitors. They must never be used for access control, billing decisions, or claims of causal conversion uplift.

## Privacy and limitations

- No background telemetry. Only completed form submissions appear in `project_briefs`.
- No raw referer, visit history, personal data or raw search terms are included as attribution.
- Existing website contact forms are not changed in their validation, notification or delivery process.
- Visitors with JavaScript disabled can navigate and submit normally, but attribution across intermediate pages may be absent.
- Following an article through multiple untagged intermediate pages can lose attribution. One direct article → service → enquiry path is supported.
- This identifies **lead counts by path**, not a true conversion **rate**. Conversion rate requires an independent, privacy-reviewed denominator such as aggregated page traffic; GSC clicks alone are incomplete.

## Safe read-only report (no personal data)

```sql
SELECT
  COALESCE(NULLIF(details->>'via', ''), 'unattributed') AS enquiry_path,
  mode,
  COUNT(*)::integer AS submissions,
  COUNT(*) FILTER (WHERE status = 'notified')::integer AS notifications_sent,
  MIN(created_at)::date AS first_date,
  MAX(created_at)::date AS latest_date
FROM public.project_briefs
WHERE created_at >= now() - interval '90 days'
  AND source IN ('brief-builder','websites-contact','visuals-contact')
GROUP BY 1, 2
ORDER BY submissions DESC, enquiry_path, mode;
```

This report intentionally returns no name, email, message, IP hash or free-text details.

## Test and deployment

Run `npm run prebuild` or `node scripts/check-guide-enquiry-attribution.mjs` to validate the allowlist, same-origin propagation, Article / Service distinction, rendering preset, static crawlable links and contact form transport.

GitHub merge alone is **not** proof the feature is live. The actual conversion trail works only after the changes are published; Vercel deployment remains a separate release concern. Do not query or create extra visits for smoke tests: this feature sends no request until an enquiry is submitted.
