# Registrar inventory reconnection

The shared inventory service counts authentication rejections per registrar connection. A 401 or an explicit invalid credential response starts a 24-hour wait. The next due scheduler pass after that deadline can try again. An unrelated failure before the second rejection resets the credential streak. Permissions, network errors, proxy failures and rate limits follow their existing handling. Session imports with separate reconnect flows keep their own rules.

After the second consecutive rejection, scheduled and whole-portfolio inventory refreshes skip the connection. Other accounts continue independently. The cache still shows last-known domains and dates. Saved auto-renew settings do not establish payment. Check actual renewal dates with the registrar. The reminder service uses the existing opt-in and delivery ledger and marks dates on paused connections as cached.

## Restore access

Open Settings → Registrars. Check the affected account at the provider. If access was restored without changing credentials, choose Sync now from that account’s menu. Otherwise replace the credentials on the existing account and choose Save. The app tests the candidate before changing the saved connection. A rejected replacement leaves the previous cache intact. A validated replacement invalidates the old account data and the settings screen requests a fresh list. Confirm the new time and inventory after the list succeeds. A failed manual check on an unchanged paused connection does not restart scheduled calls.

## Hosted operations

The signed monitor reports the paused count and opaque incident IDs. A new pause queues a service notice for the verified owner, grouping simultaneous pauses. The sender rechecks that the pause is current before sending through the budgeted outbox. QA accounts are excluded. An uncertain submission is held for reconciliation. A continuing pause should not trigger repeat mail. The separate operations alert can change when expiry risk changes.

Older inventory records only contain a total failure count and the latest status. On upgrade, a saved HTTP 401 with a scheduled retry and at least two failures is treated as paused without sending historical notices. The operator should check the last two actual registrar responses before inferring that both were authentication failures. New observations track a distinct credential streak. A scheduler wake alone does not prove a provider request.

Production verification checks the active engine, the signed account status, the shared collector and notification receipts. Do not create live credential failures to test recovery. Use the Worker fixture for rejection, invalid replacement and recovery tests.
