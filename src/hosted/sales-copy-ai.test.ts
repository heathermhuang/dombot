import { describe, expect, it, vi } from 'vitest';
import { emptySale } from '../shared/hosted-sales';
import { PROOF_HEADER } from '../shared/gateway-proof';
import { generateSalesCopy, salesCopyRequest } from './sales-copy-ai';

const domain = '015.io';
const listing = emptySale(domain, 'fixture');
const workspace = '11111111-1111-4111-8111-111111111111';
const modelReply = {
  useCases: ['a numbered project directory', 'a short-link service'],
  categories: ['Numeric', 'Short links'],
};
const copy = {
  description:
    '015.io could be used for a numbered project directory or a short-link service.',
  categories: modelReply.categories,
};

function fixture(
  draft = listing,
  options: { budget?: boolean; found?: boolean } = {},
) {
  const run = vi.fn().mockResolvedValue({ response: modelReply });
  const fetch = vi
    .fn()
    .mockResolvedValue(
      options.found === false
        ? new Response(null, { status: 404 })
        : Response.json({ draft, published: null }),
    );
  const first = vi
    .fn()
    .mockResolvedValue(options.budget === false ? null : { count: 1 });
  const prepare = vi
    .fn()
    .mockReturnValue({ bind: vi.fn().mockReturnValue({ first }) });
  const env = {
    SALES_COPY_AI: { run },
    CONTROL_DB: { prepare },
    CANONICAL_ORIGIN: 'https://example.com',
    WORKSPACES: JSON.stringify([
      { id: workspace, binding: 'WORKSPACE_0', label: 'Test' },
    ]),
    GATEWAY_KEYS: JSON.stringify({
      [workspace]: 'fixture-gateway-key-is-not-production',
    }),
    WORKSPACE_0: { fetch },
  } as unknown as HostedEnv;
  return { env, run, fetch, prepare };
}

describe('private AI listing copy', () => {
  it('reads the authorized listing and sends only its domain name to the model', async () => {
    const { env, run, fetch, prepare } = fixture();
    const response = await salesCopyRequest(
      env,
      workspace,
      'WORKSPACE_0',
      'owner-fixture',
      listing.id,
    );
    expect(await response.json()).toEqual({ copy });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const request = fetch.mock.calls[0][0] as Request;
    expect(request.method).toBe('GET');
    expect(request.headers.has(PROOF_HEADER)).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(2);
    const [, input] = run.mock.calls[0];
    expect(
      input.messages.filter(
        (message: { role: string }) => message.role === 'user',
      ),
    ).toEqual([{ role: 'user', content: domain }]);
    expect(JSON.stringify(input)).not.toContain(listing.id);
  });

  it.each([
    [{ ...listing, description: 'Owner-written' }, {}, 200],
    [listing, { found: false }, 404],
    [listing, { budget: false }, 429],
  ] as const)(
    'does not invoke the model for existing copy, missing access or exhausted budget',
    async (draft, options, status) => {
      const { env, run } = fixture(draft, options);
      const response = await salesCopyRequest(
        env,
        workspace,
        'WORKSPACE_0',
        'owner-fixture',
        draft.id,
      );
      expect(response.status).toBe(status);
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('rejects unsafe or unstructured model output', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({
        response: {
          ...modelReply,
          useCases: ['a $125 domain', 'guaranteed traffic'],
        },
      })
      .mockResolvedValueOnce({ response: '{"description":3}' });
    await expect(
      generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
    ).rejects.toThrow();
    await expect(
      generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
    ).rejects.toThrow();
  });
});

it('keeps a useful concept when the model returns a second invalid concept', async () => {
  const run = vi.fn().mockResolvedValue({
    response: {
      useCases: ['a numbered archive.', 'https://example.com'],
      categories: ['Numeric'],
    },
  });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).resolves.toEqual({
    description: '015.io could be used for a numbered archive.',
    categories: ['Numeric'],
  });
});
