# Connecting a registrar on mobile

Domains.Domains should get an owner from **Connect a registrar** to a verified portfolio count. The first useful permission is ongoing access to the list of domains and their expiry dates. DNS changes, transfers, spending and renewals need separate authority.

## Current implementation

1. The owner opens Add → Connect a registrar. The existing authorized setup catalog returns reviewed links from `src/shared/registrar-help.ts`. The mobile app opens the provider in a system browser. Sample mode stays offline. Users who already have a key can go straight to the form.
2. Selecting Dynadot first shows any matching accounts in the current portfolio. Opening one uses its existing account filter and sync status without a new connection request. For a new live connection, select **Connect with API key**. For [Dynadot](https://www.dynadot.com/help/question/find-API-settings), the owner unlocks Tools → API, enables access and supplies the production key and matching secret. The existing REST connector signs requests and checks account information. A restricted key needs access to that check and the domain list. Confirm those permissions with a controlled account before claiming a domains-only key works.
3. Only the explicit Dynadot pre-save 401 result becomes HTTP 422 with code `dynadot_key_rejected`. A gateway 401 means the user needs to sign in. Missing codes, timeouts, save errors, forbidden responses and throttling stop automatic checks. An older app still gets an actionable message. An older gateway still works with manual retry.
4. Web and mobile check immediately and aim for 30 seconds, 1, 3, 5 and 10 minutes from the first attempt. Six requests fit one otherwise unused mobile workspace budget. Other attempts can consume that budget. Stop on any rate limit. Mobile keeps the form in memory, skips missed intervals, and checks only in the foreground. Stop waiting to edit. Leaving the form, locking the app or killing the process discards the pending check.
5. After the tenant saves the connection, the gateway syncs that specific new account and reads back its metadata. The phone receives only `ok` and `synced`. A count of zero means the list was empty. A null count means the save succeeded but sync was unconfirmed. Never repeat account creation to recover a failed sync. Use the existing portfolio refresh.
6. For a snapshot without API access, select **Choose Dynadot CSV**. The phone recognizes the [Dynadot export](https://www.dynadot.com/help/question/download-domain-list) by Domain, Renewal Status, Punycode, Expiration Date and Expiration Date Timestamp. Up to 100 rows and 64 KB are supported per file. The preview and save requests carry domain names, calendar expiry dates and recognized auto-renew flags only. A folder can include externally registered domains, so importing a file never establishes Dynadot ownership. Account credentials, contact data, notes and folder names are unnecessary. There is no ongoing refresh for a snapshot.

## Next implementation for approval without copying a key

Offer **Continue with registrar** only for providers that support this app. Keep **Use an existing key** available. Use the hosted setup boundary for both native platforms. The mobile app should never handle a provider-issued long-lived key in this flow.

| Operation | Owner and contract |
| --- | --- |
| Start | In `src/hosted/mobile.ts`, require a current device with setup access. Bind a short-lived attempt to user, workspace, device, provider and account label. Return an opaque attempt ID and the provider's authorization URL. Deduplicate double taps and limit outstanding attempts. |
| Authorize | Open a system browser from `mobile/src/client.ts`. The owner handles sign-in, verification and access choices on the provider's site. Return via a verified HTTPS Universal Link or Android App Link. Keep existing Domains.Domains sign-in separate. |
| Finish | Recheck setup authority and all bindings. Validate approval with the provider. Only one request can claim an attempt. Duplicate app returns should read its existing result. Store durable credentials only in the tenant credential store. Exclude callback URLs, keys and tokens from logs and analytics. |
| Verify | Check granted scope and account identity. Run the existing validation, save and first-sync path once. On a narrower grant, keep inaccessible history separate and avoid interpreting omitted names as transfers. Never expand permissions automatically. |
| Recover | On denial, remove the pending attempt. On expiry, offer a fresh start. If the provider may have issued a credential but saving is uncertain, reconcile the account before offering another grant. Include explicit disconnect and provider revocation instructions. |

### Dynadot

[Dynadot MCP](https://www.dynadot.com/domain/mcp) requires prior API activation and MCP enablement. A supported third-party client can ask the user to sign in. First qualify our own hosted callback, a provider-enforced read-only grant, inventory completeness, expiry data, refresh after access-token expiry and revocation. Use a dedicated read-only adapter for an approved grant. A browser authorization does not establish that an MCP token works as a REST key and secret. Keep the REST form for new accounts until Dynadot supports owner-approved provisioning for this client.

### Porkbun

Use [Porkbun's documented approval flow](https://porkbun.com/api/json/v3/spec) with PKCE and an explicit read scope. Omitting scopes requests full access. Register HTTPS app links for both platforms. Store the verifier on the hosted side. Use the provider's 30-minute approval and 10-minute post-approval windows. Check effective permissions and domain restrictions before saving. Use a foreground status check after return instead of polling through shared egress. Sandbox issuance skips browser approval, so test the browser return separately.

## Release checks

- Run the mobile type check and tests, the hosted mobile fixture and the web connection tests. Repack and verify the managed engine when changing shared help or the web renderer.
- On physical iOS and Android, verify opening settings and returning with biometrics both on and off, cancellation, an expired login, a delayed key, a restricted account, zero holdings and multiple accounts at the same registrar.
- Compare the visible count and expiry dates with the authorized inventory. Confirm a later unattended sync. Revoke access and confirm that cached data is marked stale without losing holdings or creating another account.
- For rollout analysis, measure first confirmed sync per setup start, time to that sync, manual fallback and the next scheduled sync. Separate cancellations from failures. Keep provider account data out of metrics.
