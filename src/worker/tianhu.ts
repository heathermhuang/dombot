import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { tianhuResult } from '../shared/renewal-evidence';
import { readBoundedUtf8 } from '../shared/bounded-utf8';

export function tianhuLookup(env: Partial<Env>) {
  const {
    DOMBOT_WORKSPACE_ID: workspace,
    DOMBOT_GATEWAY_SECRET: secret,
    DOMBOT_PUBLIC_DIRECTORY: gateway,
  } = env;
  if (env.DOMBOT_AUTH !== 'gateway' || !gateway || !workspace || !secret)
    return undefined;
  return async (domain: string) => {
    const request = new Request(
      `https://directory.internal/internal/tianhu/${workspace}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(domain),
        signal: AbortSignal.timeout(9000),
        redirect: 'manual',
      },
    );
    request.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(secret, workspace, null, request),
    );
    const response = await gateway.fetch(request);
    if (!response.ok) {
      await response.body?.cancel();
      throw Error('Tian.hu unavailable');
    }
    return tianhuResult.parse(
      JSON.parse(await readBoundedUtf8(response.body, 512)),
    );
  };
}
