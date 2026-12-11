# AJM advertising access and single-image preparation

The homepage advertises AJM with package names only. Detailed terms require a verified, active account with a trusted AJM approval or entitlement. Existing orders and receipts retain their original prices, IDs and duration snapshots. The single-image screen is private preparation, not a new public placement.

## Changed files

| Files | Change |
| --- | --- |
| `index.html` | `#advertising` and `#home-pkg-strip` use the minimal `get_public_ad_packages` RPC; cards show existing names/badges only. Promotional copy and enquiry CTA explain the access request. Featured-ad loading is retained. |
| `ajm-advertising-hub.html` | Public/deep-link/modal entry points show names and a sign-in, verification, access-request, pending or unavailable state. Legacy hard-coded webpage inclusions are removed. Approved users retain package configuration and checkout. Identity changes clear downloaded details and prevent stale catalogue responses. |
| `ajm-ad-preparation.html`, `assets/usse-ad-preparation.mjs`, `assets/usse-ad-preparation.css`, `assets/usse-ad-image-core.mjs` | Verified-admin access review and a dedicated single-image preparation screen: file/drop selection, signature/size/decoded-dimension checks, mobile preview, stable reservation retries, private Storage upload and existing order/creative review integration. |
| `ajm-ad-management.html` | Prepared images link from the existing order register to private review; activation/invoice controls are not offered for unreleased preparations. |
| `ajm-admin-panel.html`, `assets/usse-workspace.js` | Discoverable admin navigation to advertising access and image drafts. |
| `serve.json`, `server.mjs`, `assets/usse-site-core.mjs` | Route for the preparation workspace; noindex and exclusion from public traffic tracking. Static shells contain no protected catalogue data; RPCs/Storage enforce all permissions. |
| `assets/usse-site-admin.mjs` | Distinguishes tracking-enabled time from first recorded traffic, without resetting the history. |
| `package.json`, `validate-static.mjs`, `test-rls.mjs`, `tests/advertising-access.test.mjs`, `tests/advertising-access-live.sql`, `tests/advertising-controls-regression-live.sql` | Validation, authorization, image and regression checks; `npm run dev` uses the existing Node server. |
| `supabase/migrations/20261211002651_approved_advertising_catalogue_and_image_preparation.sql` | Additive private approval/preparation records, source-level catalogue restriction, private image bucket, publication guard and first-recorded analytics timestamp. Existing applied migrations are unchanged. |

## Access rules

- A default `member` account is created automatically at registration; it is not approval. The `subscriber` role historically enables statistics and is not, by itself, approval for the advertising catalogue.
- Email confirmation and an active account are required. A verified active administrator qualifies. Existing owners of approved business listings, current memberships whose start date has arrived, and active advertising subscriptions qualify through their trusted records.
- An explicit advertising approval can grant catalogue access to another account. An explicit revocation overrides member entitlements; it does not disable the account or rewrite its roles, listings or orders. Admins review requests under **Ad access & image drafts → Advertising access**, with revision checks and audit entries.
- Anonymous/pending accounts receive only `code` and `name`. Direct package/option reads are blocked by grants/RLS. Internal full-detail helpers cannot be invoked by clients. Creating a new order enforces approval in PostgreSQL.
- Existing owned order snapshots, payment proof and creative handling remain available through their owner-bound workflows, even when current catalogue access is unavailable. Historical receipts are authorized account records, not a public catalogue.
- The existing commerce admin guard now requires an active, verified administrator, matching the newer AJM workspaces.

## Single-image preparation

Only verified, active admins can prepare an image. Select an existing display-ad package as review context; this preserves the existing order format and does **not** define a new placement. One JPG/PNG/WebP up to 5 MB is accepted, at least 300 × 300 pixels and at most 40 megapixels / 10,000 pixels per side. Browser validation checks file signatures and decoding. The submission RPC checks reserved MIME, size, ownership and stored-object metadata.

Images are in the private `ad-image-preparations` bucket. Signed URLs are generated only for authorized admin review and are not stored as public ad URLs. Submissions enter the existing order/creative record; activation is rejected in the database until rollout is implemented. Public ad delivery also excludes preparations. No new package, price, public placement or member upload permission is created.

## Regression evidence

- `npm test`: static entries, text contrast, listing renewal, auth/provisioning, leads, admin app, Marketplace/JobZone/PDFs/flyers/mini-ads, taxonomy, emails, referrals, routing/SEO, advertising reporting, placement controls, site analytics/tracker and new advertising authorization checks.
- Local PostgreSQL/PGlite checks cover anonymous, pending/default member, subscriber-only, unverified admin, approved business, explicit approval, revoked, active/future memberships and admin states; restrictive RLS; stable request/order terms; private image storage, retries and activation/delivery blocks.
- Live-schema checks run inside a transaction and roll back. They exercise the real order creation, creative and proof submission, admin confirmation, rejection of duplicate confirmation, pause/resume, image preparation and activation rejection. Test orders, notifications, assets and approvals are never committed.
- Existing November 26 site-control/analytics workflow checks are rerun in rolled-back transactions, including parent/subsection availability, continuing admin access, distinct browsers/sessions, retry deduplication and Jamaica date boundaries.
- Category removal/restoration is checked against the current database; public choices change while existing post classifications stay unchanged. A temporary added category is rolled back.
- Browser QA uses fixture accounts and in-memory submissions, never production mutations. Homepage, Advertising Hub, approved checkout, access requests and private preparation are checked on desktop and in a 390-pixel mobile viewport. An actual PNG is decoded, previewed and submitted as an unpublished fixture draft.
- Before deployment the live store contained 85 traffic events. Tracking was enabled on 26 November 2026 at 8:53 AM Jamaica time. The first recorded traffic was 27 November 2026 at 4:33 AM. Existing events and the enabled timestamp are preserved; the dashboard shows both dates. Counts can increase normally after rollout.
- WIT Solution is already `pending`; its listing, submitted location, approval fields and moderation history are preserved. Pending listings remain excluded from anonymous results. Verification of the representative and submitted Jamaica location remains outstanding.

## Decisions still required from Gary

| Decision | Specific scope to confirm |
| --- | --- |
| New image placement | Which public page/section, feed or banner slot; desktop/mobile format; schedule, rotation and any frequency limits. The VayaPin example is a visual reference, not permission to publish in Google’s feed. |
| Submitter eligibility | Admin-only, approved advertisers, or verified members with moderation. Decide whether a paid package/order is required and whether members can edit/re-submit. |
| Other core AJM benefits | Public directory search/business webpage viewing, Marketplace browsing/posting/mini-ads, JobZone browsing/employer posting/applications/PDF submission, member statistics and advertiser reports. Existing public discovery, ownership, moderation and paid-builder rules remain in place until the intended audience is confirmed. |
| Further editable lists | Candidate fields found in current code: directory parish/location choices; JobZone business sectors, operation departments, employment types and work modes. Categories/subsegments already have remove/restore; packages, package options and payment destinations already have their own admin configuration. Confirm fields individually before extending list management. Security roles, lifecycle statuses and billing rules should retain explicit validation. |
| Two future specialized tabs | Names, purpose, content, intended users, approval rules, navigation position, owner, dependencies and phased rollout dates. Existing page switches support current pages; no unspecified future tabs are created. |

The VayaPin screenshot itself is not present in this request, so the preparation uses the confirmed single-image/mobile-feed concept rather than claiming a pixel-identical reproduction.

## Preparation loading repair

Migration `20261211010629_fix_ad_preparation_listing_and_recovery.sql` replaces the preparation-list query aliases that conflicted with PL/pgSQL variables `d` and `o`. Empty lists and populated draft/submission lists now have regression coverage, including their linked order details. No orders, preparations, files, grants or publication settings are changed by this repair.

The preparation page separates authentication checks from catalogue, access-request and image-list loading. A resource error retains the verified admin session, displays a readable section error and offers Refresh. Other sections remain usable. Successful submissions stay completed if refreshing the list fails, so retries cannot recreate an order. Sign-out and re-entry reset locked controls, and late responses cannot restore a previous account's draft. `tests/ad-preparation-recovery.test.mjs` exercises these states; it runs in `npm test`.

The repair passed the full `npm test` suite and the live commerce/authorization checks in a rolled-back transaction. Browser QA with fixture admin data confirmed desktop and 390-pixel mobile failure recovery: the workspace stays visible, Refresh restores the image list, and no sign-in form appears during a resource failure. Production database migration checksum was verified after installation.
