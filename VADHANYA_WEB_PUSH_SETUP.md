# Vadhanya Organic Farm — Mobile Web Push Setup Guide (₹0 Recurring Cost)

This guide explains how to activate the standard Web Push API (VAPID) notification system across **Android Chrome**, **iPhone/iPadOS 16.4+ Safari PWA**, and **Desktop Chrome/Edge/Firefox** using only existing **Cloudflare Pages Free** and **Supabase Free** infrastructure.

> **Cost Guarantee:** ₹0/month additional recurring cost. No SMS gateway, no Firebase billing, no OneSignal/Pusher subscription, and no credit card required.

---

## 1. Run Required Supabase SQL Migrations (Manual Approval Required)

Open **Supabase Dashboard → SQL Editor** for your project and run in exact order:

1. Ensure migrations `0001` through `0006` are already applied.
2. Run `supabase/migrations/0007_notification_tracking_polish.sql` (if not already executed).
3. Run `supabase/migrations/0008_web_push_and_events.sql`.

What `0008` adds (additive & idempotent — zero `DROP TABLE`, `TRUNCATE`, or `DELETE`):
- Adds `out_for_delivery` to `orders.status` and `order_status_history.to_status`.
- Adds `promo` and `support` to `notifications.category`.
- Upgrades `verify_manual_payment_atomic()` with human-readable labels (`Payment Verified`, `Payment Rejected`, `COD Collected`, `Refund Processed`).
- Upgrades `transition_order_status_atomic()` to support `out_for_delivery` and emit role-safe admin cancellation alerts.
- Creates `push_subscriptions` (strict owner-only RLS), `push_deliveries` (`service_role`-only idempotency log), `stock_alert_subscriptions`, and `customer_enquiries`.
- Adds `prune_old_push_records(30)` (`service_role`-only) to keep the 500 MB free database clean.

---

## 2. Generate Your VAPID Keypair Locally (Zero Third-Party Websites)

Run this one-liner in PowerShell / Terminal using Node.js (uses built-in `node:crypto` only):

```powershell
node -e "const c=require('node:crypto');const {publicKey,privateKey}=c.generateKeyPairSync('ec',{namedCurve:'prime256v1'});const pub=publicKey.export({format:'jwk'});const priv=privateKey.export({format:'jwk'});const rawPub=Buffer.concat([Buffer.from([4]),Buffer.from(pub.x,'base64url'),Buffer.from(pub.y,'base64url')]).toString('base64url');console.log('VAPID_PUBLIC_KEY='+rawPub);console.log('VAPID_PRIVATE_KEY='+priv.d);console.log('VAPID_SUBJECT=mailto:Info@vadhanya.com');"
```

> **SECURITY:** Do **NOT** commit `VAPID_PRIVATE_KEY` to Git or paste it into any chat or frontend code.

---

## 3. Configure Cloudflare Pages Secrets & Environment Variables

Target Cloudflare Pages project: **`vadhanya-organic-farm-pages`** *(reconcile `wrangler.toml` / `package.json` project name if deploying via CLI).*

### Option A — Cloudflare Dashboard
1. Open **Cloudflare Dashboard → Workers & Pages → `vadhanya-organic-farm-pages` → Settings → Environment variables**.
2. Add for **Production** (and **Preview** if testing previews):
   - `VAPID_PUBLIC_KEY` → paste the generated public key (Plaintext or Encrypted).
   - `VAPID_PRIVATE_KEY` → paste the generated private key (**Encrypt / Secret**!).
   - `VAPID_SUBJECT` → `mailto:Info@vadhanya.com` (or `https://your-production-domain`).
3. Redeploy so Pages Functions pick up the new secrets.

### Option B — Wrangler CLI (run locally on your machine)
```powershell
npx --yes wrangler@4.176.0 pages secret put VAPID_PUBLIC_KEY --project-name=vadhanya-organic-farm-pages
npx --yes wrangler@4.176.0 pages secret put VAPID_PRIVATE_KEY --project-name=vadhanya-organic-farm-pages
npx --yes wrangler@4.176.0 pages secret put VAPID_SUBJECT --project-name=vadhanya-organic-farm-pages
```

*(Note: Never expose `VAPID_PRIVATE_KEY` in `.html`, `.js`, `manifest.json`, or `sw.js`. Only `GET /api/push/config` serves `VAPID_PUBLIC_KEY`.)*

---

## 4. Recommended Cloudflare WAF Free Rate Limits

Because Cloudflare Pages Free has no KV/Durable Object rate-limit binding configured in `wrangler.toml`, configure free WAF Rate Limiting rules in **Cloudflare Dashboard → Security → WAF → Rate limiting rules** for:
- `POST /api/orders`
- `POST /api/orders/payment-reference`
- `POST /api/orders/track`
- `POST /api/store/enquiries`
- `POST /api/store/stock-alerts`
- `POST /api/push/subscribe`
- `POST /api/push/test`

---

## 5. Free-Tier Limitations (Honest Expectations)

| Service | Free Limit | Impact & Mitigation |
|---|---|---|
| **Cloudflare Pages Functions** | **100,000 req/day** pooled (resets `00:00 UTC`), **10 ms CPU/request** | Offer broadcasts are batched (`10` subscriptions/request) via the Admin UI loop to stay under CPU caps. |
| **Supabase Free** | **500 MB DB**, **200 concurrent Realtime connections**, **100 msg/s**, **auto-pauses after 1 week of inactivity** | Periodically run `select public.prune_old_push_records(30);` in SQL Editor if push volume grows. |
| **Web Push Services (FCM / APNs / Mozilla)** | ₹0 recurring cost (subject to browser/OS throttling) | Best-effort delivery; **in-app notifications + Realtime remain the guaranteed source of truth**. |
| **iPhone / iPad Safari (16.4+)** | Apple blocks Web Push inside regular Safari tabs | Users **must** tap **Share → Add to Home Screen** and open the Vadhanya Home Screen icon before tapping **Enable Notifications**. |
| **Email / SMS** | Not included in Web Push | This implementation provides ₹0 Web Push + In-App Realtime only. No paid SMS/email provider was added. |

---

## 6. Device Setup & Verification Checklist

- **Android (Chrome):** Log in → tap Bell → **Manage / Enable** → **Enable Notifications** → allow prompt → **Send Test** → lock phone / switch app → verify notification opens exact `/track-order.html?order=<id>` or `/admin/orders/?order=<id>`.
- **iPhone / iPad (iOS 16.4+ Safari):** Open site in Safari → **Share → Add to Home Screen → Add** → launch from Home Screen icon → log in → Bell → **Manage / Enable** → **Enable Notifications** → **Send Test**.
- **Desktop (Chrome / Edge / Firefox):** Same Bell → **Manage / Enable** flow. Verify clicking a notification focuses the existing tab or opens the target order/admin page.
- **Multi-Device:** Enable on phone + laptop for the same account → verify both devices appear in **Registered Devices** (masked endpoints) and both receive alerts; verify **Remove** stops future pushes on that device only.
- **Offer Consent:** Verify `Special Offers & Deals` starts **unchecked** (`pref_offers = false`); clicking **Notify Opt-in** in Admin Offers only sends to explicitly opted-in customers.
- **Privacy Check:** Confirm lock-screen push text contains **zero** phone numbers, emails, street addresses, or UTR numbers, and confirm `inventory_staff` admins receive zero customer names or payment alerts.
