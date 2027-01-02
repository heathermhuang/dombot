# Shared portfolio capabilities

The managed service uses one [release policy](../hosted/portfolio-features.json) for existing portfolios and the provisioning template. It describes feature availability. It grants no user or agent access to another portfolio.

## Release checks

1. Validate tenant schemas and the immutable gateway-to-tenant bindings. Compare the active template, roles, prior versions and scheduled jobs. Preserve unrelated settings. Keep a private rollback snapshot.
2. Before using the inquiry policy, verify the applicable published buyer privacy notice, sender, limits, canonical host, widget and secret. Provide the public site key as a template binding and the matching private verification key as a separate provisioner secret. Never put secrets into templates, repository files or receipts. Existing tenant secrets must be inherited. A missing secret must block setup rather than create a broken portfolio.
3. Require the same policy in a new portfolio and both deployment types. Test an unrelated account with different providers, a new account and a blank import. Confirm disconnected, denied and revoked states. Check the public catalog sample queries. Keep compatible readers and cleanup active through rollout.
4. Verify authorization independently of availability. An enabled feature still needs the signed owner session, workspace membership, applicable email verification, proof of domain control and explicit review before publication. The DNS check validates a TXT record. It cannot edit a zone. Never enable automatic DNS replacement, public releases or spending as a consequence of capability rollout.
5. Scope exceptions for emergencies should identify the operational reason, expiry and removal owner. Maintain shared queue limits, audit events and collision checks. A registrar connector never grants itself a session. Authorized legacy imports remain account-bound. MCP policies restrict existing access and do not grant OAuth scopes. Legacy bookmarks and published standalone sites keep their own URLs and content.

## Missing dates

From the web portfolio review, or Home and Undated on the phone, select **Check missing dates**. The review identifies only manual holdings without a date. Each request sends the names shown to public registries. The result shows a source, a candidate expiry or why it cannot be used. The owner selects what to save. A review expires in ten minutes. No renewal or payment is submitted.

The gateway validates the name, tenant, owner and review. The tenant rechecks the entire selection under its state lock and rejects changed, deleted, taken over, dated or ineligible entries before saving. The operation only fills the expiry field and updates the edit timestamp. It never creates a holding or changes registrar, price or auto-renew. A registry expiry may differ from a billing deadline.

Discover the registry from IANA. For CentralNic, prefer the WHOIS server listed by IANA for the suffix when available. Other registries use RDAP first when listed. WHOIS also supports country codes without RDAP and transport outages. A refused or rate-limited query must not trigger a second request to another service. Do not follow referrals or accept a caller-supplied server. Ambiguous dates and generic HTTP errors stay unknown. Leave unsupported formats blank. Test both bundled clients with a synthetic account before distribution.
