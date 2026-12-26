# Domains for iOS and Android

Use Node 24 and run `npm ci`, `npm run typecheck`, and `npm test` in this directory. Use `npm run ios` or `npm run android` for a native development build. Both package identifiers are `domains.domains.mobile`. The app offers a clearly labelled sample alongside the live account flow. The sample runs locally and never contacts a registrar or an MCP service.

## Local signing and distribution

Run the following commands from `mobile/` on the release Mac after `npm ci`. The Expo SDK generates the native projects locally. Gradle and Xcode compile, sign and package the app on the Mac. The Expo project ID is used for push registration. The build commands do not submit jobs to EAS Build.

- `npm run build:android` creates `build/Domains.aab` for Play and `build/Domains.apk` for direct installation. Use JDK 21, the Android SDK and the existing Domains upload key. Store the private Android keystore configuration at `~/.domains/signing/credentials.json` or point `DOMAINS_SIGNING_FILE` to its absolute path. The keystore path resolves relative to that file. Keep both files owner-only outside the checkout. The script verifies both signatures against the expected certificate. Set `GOOGLE_SERVICES_JSON` to the absolute path of the Firebase file for this package before qualifying push.
- `npm run build:ios` uses CocoaPods and Xcode to export `build/Domains.ipa`. Install the Magic Crystal Limited Apple Distribution identity and the matching Domains App Store Beta profile first. The archive builds in a fresh local directory outside synced Documents. Set `DOMAINS_IOS_WORK` to an absolute path to reuse a dedicated workspace. Preserve the resulting archive and dSYMs for shipped versions. Use the Apple developer account’s existing App Store Connect upload workflow.
- Increment the iOS build number and Android version code in `app.json` for each store upload. Use TestFlight and Play internal testing after creating the store records. Store signing, deployment and device alert acceptance are distinct checks.

## Hosted beta

Apply the control migrations through `0051_mobile_inbox.sql` before enabling `MOBILE_ENABLED=true` on the existing Domains.Domains gateway. The phone exchanges a single-use approval with S256 PKCE and stores the resulting device credential in SecureStore. The device expires with its authorizing session, currently at most seven days. Logging out of that web session removes its phone registrations. The phone shows verified inquiries, replies and spam controls in Inbox. Devices approved before build 2 need a one-time reconnection to use conversations. Account setup, deletion and registrar management open the authenticated website.

Ask uses a separate OAuth grant for `portfolio:read`. Enable MCP in the portfolio first. Suggested questions run with deterministic filters. To support additional phrasing, enable `MOBILE_ASK_AI=true` with the gateway's Workers AI binding. The model receives the current question and, for follow-ups, the previous search filters. It does not receive portfolio rows, messages or grants. The gateway validates the proposed filters and calls the authorized MCP server. Build 3 pages through 100 holdings at a time. Older clients retain their 25-row response. The app computes summaries from the returned rows and only totals a complete selection. New chat clears the in-memory conversation.

Use + on Home or Domains to add an existing domain, import CSV or connect a registrar. Setup runs on the authenticated website in a system browser sheet. Close it to refresh. Phone approval returns to the registered session automatically.

Alert enrollment requires the gateway secret `MOBILE_EXPO_ACCESS_TOKEN` and credentials for the linked Expo project. Set up APNs and the Android FCM v1 service account with the push provider. Keep signing and service credentials outside git.

Before inviting testers, verify sign-in, an off-device registrar update, recheck, reminder decisions, a private MCP question, a verified buyer alert and logout on physical iOS and Android devices. Check that a phone with renewal email disabled can receive push, and that quiet hours and sign-out suppress it. Inspect device presentation and the hosted receipt separately.
