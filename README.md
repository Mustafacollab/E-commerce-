# Mustafa Store — ecommerce MVP

A small, understandable single-store ecommerce application built with **Node.js + Express + EJS + SQLite**. It keeps the storefront server-rendered and lightweight, uses SQLite for local development, bcrypt for password hashes, sessions stored in SQLite, and Stripe Checkout for hosted payments. Stripe receives card details directly; this app never handles raw card data. This stack is inexpensive to run, easy for a small team to maintain, and can later move to PostgreSQL without changing the storefront concept.

## 1. Run locally

Requirements: Node.js 20+ and npm.

```bash
npm install
cp .env.example .env
# Edit .env: set SESSION_SECRET and ADMIN_PASSWORD at minimum
npm start
```

Open http://localhost:3000. The database and sample products are created automatically on first run.

Default admin login (change before any public deployment):
- Email: `admin@mustafa.store`
- Password: `ChangeMe123!`

## 2. Stripe test payments

1. Create a Stripe account and open the **test-mode** API keys page: https://dashboard.stripe.com/test/apikeys
2. Put your `sk_test_...` and `pk_test_...` values in `.env`.
3. Set `BASE_URL` to the public HTTPS URL when testing a deployed environment.
4. Restart the server. Checkout redirects to Stripe-hosted Checkout. Use Stripe's published test card numbers in test mode.
5. Before going live, replace with live keys only after completing business verification, webhook handling, refund testing and compliance checks.

The starter creates the order before redirecting to Stripe. For production, add a signed Stripe webhook as the authoritative payment confirmation mechanism (do not rely only on the browser success redirect), idempotency, refund handling and reconciliation.

## 3. Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000) |
| `BASE_URL` | Canonical public URL for redirects and sitemap |
| `SESSION_SECRET` | Long random secret for session signing |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Initial admin account |
| `CURRENCY` | ISO currency code, default `inr` |
| `STORE_NAME` | Store brand |
| `STRIPE_SECRET_KEY` | Stripe test secret key (`sk_test_...`) |
| `STRIPE_PUBLISHABLE_KEY` | Stripe publishable key (reserved for client-side Stripe.js if added) |

## 4. Included

- Responsive home, catalog, category filter, search, sort and product detail pages.
- Sample catalog, images, variant options, stock display and customer reviews.
- Session-backed cart, quantity changes, coupon `WELCOME10`, shipping threshold, estimated tax and checkout.
- Stripe-hosted payment session in test mode when keys are configured.
- Customer registration/login, bcrypt password hashing, account order history and saved addresses.
- Admin dashboard: product creation, inventory overview, archive products, order list and status updates.
- About, Contact, FAQ, Shipping & Returns and Privacy placeholder pages.
- SEO description/OG basics, clean product slugs, sitemap.xml and robots.txt.
- Analytics event hook (`window.trackStoreEvent`) ready for a consent-aware provider.
- Helmet security headers and HTTPS-aware secure session cookies in production.

## 5. Before launch — important production work

This is a functional MVP scaffold, **not a claim of production certification**. Complete these before taking real orders:

- **Passwords:** add secure, expiring, single-use password-reset tokens and a transactional email provider. The forgot-password route is a safe placeholder and does not reset passwords yet.
- **Emails:** connect SMTP/Resend/Postmark and implement `sendOrderEmail()`; add order, shipping, cancellation and refund notifications.
- **Payments:** add Stripe webhook signature verification, idempotent stock deduction, refunds, failed-payment expiry and reconciliation. Current demo success handling is intentionally minimal.
- **Security:** add CSRF protection, rate limiting, login throttling, stricter content security policy, input validation, audit logs and admin MFA. Rotate all default secrets.
- **Tax/legal:** current 5% tax and shipping rules are demonstration defaults only. Replace with correct GST treatment, invoices, business registrations, consumer disclosures, privacy/returns policies and local legal/accounting advice.
- **Shipping:** connect a courier/fulfilment provider, serviceability, tracking and shipping label workflow.
- **Operations:** use managed PostgreSQL for production, automated backups, monitoring, error reporting, image hosting/CDN and tested restore procedures.
- **Inventory:** current MVP reserves/deducts stock in a simple flow; add transactional inventory reservations and concurrency safeguards for high-volume sales.
- **Email verification:** add verification and account recovery before public launch.

## 6. Customise defaults

- Products: Admin dashboard or SQLite `products` table.
- Currency/store name: `.env`.
- Shipping/tax/coupon calculation: `totals()` in `server.js`.
- Categories: derived from product records; add category records if you need managed category SEO.
- Branding: `public/style.css` and EJS templates in `views/`.
- Content: `/about`, `/contact`, `/faq`, `/shipping`, `/privacy` route strings in `server.js`.

## 7. Deployment

Deploy on a Node.js host (Render, Railway, Fly.io, VPS) with persistent disk storage or migrate SQLite to PostgreSQL. Set `NODE_ENV=production`, a strong `SESSION_SECRET`, admin credentials, Stripe keys and the exact HTTPS `BASE_URL`. Terminate TLS at the host/reverse proxy. Do not commit `.env` or the SQLite database. Run database backups and test restores.

## 8. Scope

This is a **single-merchant store** for Mustafa, not a multi-vendor marketplace. It does not include a native Android/iOS app, warehouse ERP integration, advanced promotions, subscription billing, loyalty points, multi-warehouse stock, or a full shipping carrier integration. Those are separate phases.

## 9. Use it from an Android phone

The storefront and admin dashboard are responsive and can be used in Chrome on Android. The project also includes basic PWA install support:

1. Deploy the project to a public HTTPS host (see Deployment above).
2. Open the deployed store URL in Chrome on Android.
3. Open Chrome's three-dot menu and choose **Add to Home screen** or **Install app** (wording depends on Chrome version).
4. The Mustafa Store shortcut opens in an app-like full-screen window. Keep internet available for shopping, login, checkout and admin work.

You can operate `/admin` from the phone browser after signing in with the admin account. This is an installable website/PWA, not a native Android APK. A native app would be a separate project.
