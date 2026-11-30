# Atmosferi: Guide → Service Hubs → Enquiry | 2026-11-30

## Why this change

The earlier first-party attribution followed an editorial Article to a specific commercial landing, or straight to `contact.html` / `start.html`. It could be lost when a visitor instead used the ordinary navigation to `services.html`, `pricing.html`, or `websites.html` before enquiring.

The new link bridge keeps **only an allowlisted, coarse `via` code** as the visitor follows these three hubs to a service or enquiry. It does not record pageviews, store a browser history, assign visitor IDs, use cookies, or perform analytics requests. Existing `lang`, `from`, and URL fragments are retained. External links, editorial non-commercial links, and visitors without a valid inbound `via` are unaffected.

Existing and new allowed values:
- `guide_digital`, `guide_visualisation`, `guide_development`, `guide_technical`: **new, coarse origin from an individual Article**, classified using the same four topic rules as the generated `/guides` archive. The classification is based on the public editorial slug; no article slug, headline or visited URL is sent with the enquiry.
- `guide_article`: **legacy origin** from individual articles before the four-way split; remains accepted for links already shared.
- `guides_hub`: direct enquiry from the guide collection.
- `guides_digital`, `guides_visualisation`, `guides_development`, `guides_technical`: editorial category-card route from the collection.

The `guide_*` and `guides_*` prefixes deliberately distinguish a specific published Article from the **category link in the archive**. These codes describe the *path*, not whether the original visitor arrived through Google, social media or a bookmark.

**No new schema, event endpoint or database write** is necessary. `assets/site.js` and the hub-only `assets/seo-referral-hubs.js` rewrite link URLs in the visitor's browser; the already-existing contact / start form passes the allowlisted value only when a person submits a real enquiry.

## Measured baseline (read-only, before the change)

Read from **production** `public.project_briefs`, aggregated over the last 90 days on 2026-11-30, limited to sources `brief-builder`, `websites-contact`, and `visuals-contact`:

| Mode | Enquiries | Notified | Coarse guide origin |
| --- | ---: | ---: | --- |
| web | 3 | 3 | none |
| viz | 1 | 1 | none |

Four recorded submissions, **zero with a `via` value**. They predate or do not use the attribution path; absence of `via` does **not** show that editorial SEO has zero influence. No click-through or conversion lift is yet measurable.

## Repeatable, non-PII report

```sql
SELECT
  COALESCE(NULLIF(details->>'via', ''), 'unattributed') AS enquiry_path,
  mode,
  COUNT(*)::integer AS submissions,
  COUNT(*) FILTER (WHERE status = 'notified')::integer AS notifications_sent,
  MIN(created_at)::date AS first_date,
  MAX(created_at)::date AS last_date
FROM public.project_briefs
WHERE created_at >= now() - interval '90 days'
  AND source IN ('brief-builder', 'websites-contact', 'visuals-contact')
GROUP BY 1, 2
ORDER BY submissions DESC, enquiry_path, mode;
```

The report only counts **actual submitted enquiries**, not clicks, anonymous sessions, or pageviews. Do not divide by Search Console impressions to imply a conversion rate: impressions are not landing-page visits and the submission attribution is a coarse source category, not per-visitor journey tracking.

## QA before interpreting results

1. Merge an approved PR after the complete `Validate SEO content` workflow succeeds.
2. Confirm production deployment independently (a merged PR is not proof of a release).
3. Confirm three hub scripts and `assets/site.js` are actually served, and verify in the browser: Article → Services → Visualisation service → Start; Article → Pricing → Start; Article → Services → Websites → Start.
4. Only then compare new submissions by category against prior submissions and lead quality. An empty category immediately after deployment is expected if nobody submitted a form through that route.
5. Check subsequent Search Console coverage and organic landing pages separately; do not attribute ranking changes to this client-side link annotation.

Regression coverage: `scripts/check-guide-enquiry-attribution.mjs`, `scripts/check-guide-to-enquiry-journey.mjs`, `scripts/check-guide-topic-enquiry.mjs` (compares all real Article pages with the generated four-category archive), and all pre-existing SEO checks.

## Evaluating topic-level enquiries

Run the grouped report above after confirming production deployment. Compare **actual enquiries** carrying `guide_digital`, `guide_visualisation`, `guide_development` or `guide_technical` with the legacy `guide_article` and direct archive `guides_*` codes. If the count is small, show the raw numbers and avoid ranking categories by one enquiry. Only review budget, client fit or project stage after a human has assessed the real enquiry; `via` alone is not lead quality.

**SEO measurement limit:** this system does not track sessions, article pages visited, searches or anonymous users. A `guide_digital` enquiry is **not proof** that Google organic search initiated the visit. Google Search Console provides separate, aggregated impressions and clicks; these are not a valid conversion-rate denominator for `via` categories.

**Implementation:** the visitor-side classifier in `assets/site.js` mirrors the existing `groupFor()` rules in `scripts/build-guides.mjs`. Its automated test checks all published Article URLs against the actual generated guide index so edits to the taxonomy cannot silently corrupt the reports. Newly created guide pages automatically receive a topic without requiring manual per-page metadata.
