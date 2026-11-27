# Architecture decisions

## A01. Hosted recipient verification has one owner

The accounts layer records a verified address after successful email proof.
Sales, notification preferences, delivery, and lander flows use the same
workspace-scoped receipt. Reading it from the sales delivery module coupled
settings to delivery; delivery already depends on settings for opt-out.

Considered removing the direct dependency by injecting preferences into each
sales drain and moving the preference route into the sales module. Injection
duplicates composition across gateway, relay and scheduler callers. Moving the
route joins unrelated delivery and UI responsibilities. Moving the recipient
receipt and hash behind `verified-recipient.ts` keeps both dependencies directed
toward the same data owner. It also moves the credential-proof upsert to the
module that reads it.

The stored table and `sales-recipient:v1:` hash input are compatibility
contracts. Verification remains scoped to the account address and workspace.
`/sales/recipient` keeps its masked address and boolean. A failure to persist
metadata still leaves a successful email login intact.

## A02. Check portable dependencies and runtime cycles in CI

The existing lint rule rejects platform library use in portable TypeScript. The
architecture check adds resolved local dependency rules, including type-only
layering, and rejects cyclic runtime edges. It uses the installed TypeScript
compiler and produces an inspectable graph. Specifier-pattern lint alone
cannot identify transitive cycles or distinct paths resolving to the same file.
Cycle allowances identify exact edges and become errors when stale. The type
cycles in the backlog are a separate migration because their symbols are
already erased from runtime imports.
