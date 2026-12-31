export const authMdPath = '/auth.md';
export const identityPath = '/agent/identity';
export const identityClaimPath = identityPath + '/claim';
export const claimGrant = 'urn:workos:agent-auth:grant-type:claim';
export const portfolioReadScope = 'portfolio:read';

export function agentAuthMetadata(origin: string) {
  return {
    skill: origin + authMdPath,
    identity_endpoint: origin + identityPath,
    register_uri: origin + identityPath,
    claim_endpoint: origin + identityClaimPath,
    claim_uri: origin + identityClaimPath,
    revocation_uri: origin + '/revoke',
    identity_types_supported: ['service_auth', 'identity_assertion'],
    identity_assertion: {
      assertion_types_supported: ['verified_email'],
      credential_types_supported: ['access_token'],
    },
  };
}

export function agentAuthInstructions(origin: string) {
  const resource = origin + '/mcp';
  return `# auth.md

Domains.Domains supports agent registration for read-only access to an existing portfolio. The account owner signs in and approves the connection.

## Discover

Read [OAuth protected resource metadata](${origin}/.well-known/oauth-protected-resource/mcp) for the resource \`${resource}\` and [authorization server metadata](${origin}/.well-known/oauth-authorization-server) for identity, token and revocation endpoints.

## Register

POST JSON to \`${origin}${identityPath}\` with \`{"type":"service_auth","login_hint":"<account email>"}\`. Older clients may use \`{"type":"identity_assertion","assertion_type":"verified_email","assertion":"<account email>"}\`. Both require owner approval. The response includes a private \`claim_token\` and a \`claim\` object.

Give the owner only \`claim.verification_uri\`. Never request the owner’s verification code. The owner signs in to the matching account, confirms the private code on the approval page and decides whether to grant \`${portfolioReadScope}\`. Keep the claim token private.

## Claim an access token

POST form data to \`${origin}/token\` with \`grant_type=${claimGrant}\` and \`claim_token\`. Poll at the advertised interval. On \`authorization_pending\` keep waiting. On \`slow_down\` increase the interval. On \`expired_token\` start a new registration. An approved claim can be redeemed once and returns a one-hour bearer access token. Renew access with a new owner-approved registration.

## Read the portfolio

Connect an MCP client to \`${resource}\` using \`Authorization: Bearer <access_token>\`. The grant is limited to \`${portfolioReadScope}\`. [Public catalog access](${origin}/connect-agent) is available without an account.

## Revoke

POST \`token=<access_token>\` as form data to \`${origin}/revoke\`, or have the account owner remove the paired client from their MCP settings.
`;
}
