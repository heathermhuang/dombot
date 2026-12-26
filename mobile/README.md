# Domains for iOS and Android

Use Node 24 and run `npm ci`, `npm run typecheck`, and `npm test` in this directory. Use `npm run ios` or `npm run android` for a native development build. Both package identifiers are `domains.domains.mobile`. The app offers a clearly labelled sample alongside the live account flow. The sample runs locally and never contacts a registrar or an MCP service.

## Hosted beta

Apply control migration `0049_mobile.sql` before enabling `MOBILE_ENABLED=true` on the existing Domains.Domains gateway. The phone exchanges a single-use approval with S256 PKCE and stores the resulting device credential in SecureStore. The device expires with its authorizing session, currently at most seven days. Logging out of that web session removes its phone registrations. Existing account setup, account deletion, registrar management and inquiry replies open the authenticated website.

Ask uses a separate OAuth grant for `portfolio:read`. Enable MCP in the portfolio first. Suggested questions run with deterministic filters. To support additional phrasing, enable `MOBILE_ASK_AI=true` with the gateway's Workers AI binding. Only the question is passed to the model. The gateway validates the proposed filters, calls the authorized MCP server and returns up to 25 matching holdings with the total and source filters.

Alert enrollment requires the gateway secret `MOBILE_EXPO_ACCESS_TOKEN` and credentials for the linked Expo project. Set up APNs, the Android FCM v1 service account, and a `GOOGLE_SERVICES_JSON` file variable in the EAS production environment. Exclude every signing and service credential from git. With these configured, use the `beta` profiles in `eas.json` for store builds. Supply the App Store Connect app ID and Play Console submission credentials through the team's release environment.

Before inviting testers, verify sign-in, an off-device registrar update, recheck, reminder decisions, a private MCP question, a verified buyer alert and logout on physical iOS and Android devices. Check that a phone with renewal email disabled can receive push, and that quiet hours and sign-out suppress it. Inspect device presentation and the hosted receipt separately.
