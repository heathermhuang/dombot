import { describe, expect, it, vi } from 'vitest';
import { emptySale } from '../shared/hosted-sales';
import { PROOF_HEADER } from '../shared/gateway-proof';
import { generateSalesCopy, salesCopyRequest } from './sales-copy-ai';

const domain = '015.io';
const listing = emptySale(domain, 'fixture');
const workspace = '11111111-1111-4111-8111-111111111111';
const modelReply = {
  anchor: 'leading zero',
  concept: 'a coding challenge site with leading zero puzzle codes',
  audience: 'students learning to program',
  task: 'open and compare solutions to daily coding exercises',
  categories: ['Coding challenges', 'Scoreboards'],
};
const copy = {
  description:
    'A coding challenge site with leading zero puzzle codes. Students learning to program could open and compare solutions to daily coding exercises.',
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
    ).toEqual([
      {
        role: 'user',
        content: JSON.stringify({
          domain,
          observation:
            'The name is a numeric code that preserves its leading zero.',
          anchor: 'leading zero',
        }),
      },
    ]);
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
          task: 'guarantee high traffic and a $125 valuation',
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

it('rejects generic archive copy that lacks the required connection to the name', async () => {
  const run = vi.fn().mockResolvedValue({
    response: {
      anchor: 'archive',
      concept: 'an online file archive',
      audience: 'anyone online',
      task: 'store documents and find them again',
      categories: ['Archives'],
    },
  });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).rejects.toThrow(/grounded use/);
});

it('uses supplied verified context for private preview generation', async () => {
  const run = vi.fn().mockResolvedValue({
    response: {
      anchor: 'Delft',
      concept: 'a Delft neighborhood guide',
      audience: 'residents and visitors',
      task: 'find independent shops and weekend events',
      categories: ['Local guides'],
    },
  });
  const fact = {
    observation: '015 is the telephone area code for Delft in the Netherlands.',
    anchor: 'Delft',
  };
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain, fact),
  ).resolves.toMatchObject({
    description: expect.stringContaining('Delft neighborhood guide'),
  });
  expect(run.mock.calls[0][1].messages[1].content).toBe(
    JSON.stringify({ domain, ...fact }),
  );
});

it('permits a real word from a compound domain as its anchor', async () => {
  const run = vi.fn().mockResolvedValue({
    response: {
      anchor: 'note',
      concept: 'a pocket note app',
      audience: 'people between meetings',
      task: 'save a thought with one tap',
      categories: ['Note taking'],
    },
  });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'tapnote.com'),
  ).resolves.toMatchObject({
    description: expect.stringContaining('one tap'),
  });
});
