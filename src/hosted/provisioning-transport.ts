export interface ProvisioningCredentials extends Pick<
  ProvisioningBindings,
  'CF_ACCOUNT_ID'
> {
  CF_PROVISIONING_TOKEN: string;
}

/** The account-scoped transport shared by allocation, recovery and QA reconciliation. */
export function sendProvisioningRequest(
  env: ProvisioningCredentials,
  transport: typeof fetch,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', 'Bearer ' + env.CF_PROVISIONING_TOKEN);
  return transport(
    `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}` + path,
    { ...init, headers, signal: AbortSignal.timeout(45000) },
  );
}

export async function unwrapProvisioningResult<T>(
  response: Response,
  failureMessage: string,
): Promise<T> {
  const data = (await response.json()) as { success: boolean; result: T };
  if (!data.success) throw Error(failureMessage);
  return data.result;
}
