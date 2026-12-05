import { describe, expect, it, vi } from 'vitest';
import { emptySale } from '../shared/hosted-sales';
import { PROOF_HEADER } from '../shared/gateway-proof';
import { generateSalesCopy, salesCopyRequest } from './sales-copy-ai';

const domain = '017.io';
const listing = emptySale(domain, 'fixture');
const workspace = '11111111-1111-4111-8111-111111111111';
const modelReply = {
  assessment: 'generic-use',
  anchor: 'leading zero',
  concept: 'a coding challenge site with leading zero puzzle codes',
  audience: 'students learning to program',
  task: 'open and compare solutions to daily coding exercises',
  categories: ['coding challenges', 'scoreboards'],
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
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: modelReply })
    .mockResolvedValueOnce({ response: { decision: 'generic-use' } });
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
      assessment: 'generic-use',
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
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      response: {
        assessment: 'generic-use',
        anchor: 'Delft',
        concept: 'a Delft neighborhood guide',
        audience: 'residents and visitors',
        task: 'find independent shops and weekend events',
        categories: ['Local guides'],
      },
    })
    .mockResolvedValueOnce({ response: { decision: 'generic-use' } });
  const fact = {
    observation: '015 is the telephone area code for Delft in the Netherlands.',
    anchor: 'Delft',
  };
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, '015.io', fact),
  ).resolves.toMatchObject({
    description: expect.stringContaining('Delft neighborhood guide'),
  });
  expect(run.mock.calls[0][1].messages[1].content).toBe(
    JSON.stringify({ domain: '015.io', ...fact }),
  );
});

it('permits a real word from a compound domain as its anchor', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      response: {
        assessment: 'generic-use',
        anchor: 'note',
        concept: 'a pocket note app',
        audience: 'people between meetings',
        task: 'save a thought with one tap',
        categories: ['Note taking'],
      },
    })
    .mockResolvedValueOnce({ response: { decision: 'generic-use' } });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'tapnote.com'),
  ).resolves.toMatchObject({
    description: expect.stringContaining('one tap'),
  });
});

it('returns the reviewed Delft copy for a blank 015.io draft without model inference or a save', async () => {
  const delft = emptySale('015.io', 'fixture');
  const { env, fetch, prepare, run } = fixture(delft);
  const response = await salesCopyRequest(
    env,
    workspace,
    'WORKSPACE_0',
    'owner-fixture',
    delft.id,
  );
  expect(await response.json()).toEqual({
    source: 'verified-context',
    copy: {
      description:
        'Delft’s 015 area code makes this a fitting name for an independent local guide. Use it for a weekly roundup of markets, exhibitions and neighborhood events.',
      categories: ['Local events', 'Local guides'],
    },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((fetch.mock.calls[0][0] as Request).method).toBe('GET');
  expect(prepare).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it.each([
  ['1024.io', 'storage sizes in powers of two'],
  ['bargaining.ai', 'rehearse counteroffers'],
  ['broker.broker', 'compare local brokers by neighborhood'],
  ['due.date', 'before deadlines slip'],
  ['earlybird.io', 'when tickets go on sale'],
  ['holiday.holiday', 'put booking details in one itinerary'],
  ['install.app', 'the right app store or download'],
  ['okr.io', 'Objectives and Key Results'],
  ['tapnote.com', 'one-tap notes app'],
  ['stream.stream', 'browse broadcasts by topic'],
])('prepares specific copy for a blank %s draft', async (name, use) => {
  const draft = emptySale(name, 'fixture');
  const { env, fetch, prepare, run } = fixture(draft);
  const response = await salesCopyRequest(
    env,
    workspace,
    'WORKSPACE_0',
    'owner-fixture',
    draft.id,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toMatchObject({
    source: 'verified-context',
    copy: { description: expect.stringContaining(use) },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((fetch.mock.calls[0][0] as Request).method).toBe('GET');
  expect(prepare).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it('preserves published copy for a domain with reviewed context', async () => {
  const draft = emptySale('broker.broker', 'fixture');
  const { env, fetch, run } = fixture(draft);
  fetch.mockResolvedValueOnce(
    Response.json({
      draft,
      published: { description: 'Existing public copy.' },
    }),
  );
  const response = await salesCopyRequest(
    env,
    workspace,
    'WORKSPACE_0',
    'owner-fixture',
    draft.id,
  );
  expect(await response.json()).toEqual({ copy: null });
  expect(run).not.toHaveBeenCalled();
});

it('keeps similar names in the normal model screening path', async () => {
  const draft = emptySale('broker.brokers', 'fixture');
  const { env, run } = fixture(draft);
  run
    .mockReset()
    .mockResolvedValue({ response: { assessment: 'needs-review' } });
  const response = await salesCopyRequest(
    env,
    workspace,
    'WORKSPACE_0',
    'owner-fixture',
    draft.id,
  );
  expect(await response.json()).toEqual({ copy: null });
  expect(run).toHaveBeenCalledTimes(1);
});

it('keeps an owner-authored 015.io description ahead of reviewed contextual copy', async () => {
  const drafted = {
    ...emptySale('015.io', 'fixture'),
    description: 'My existing public copy.',
  };
  const { env, run } = fixture(drafted);
  const response = await salesCopyRequest(
    env,
    workspace,
    'WORKSPACE_0',
    'owner-fixture',
    drafted.id,
  );
  expect(await response.json()).toEqual({ copy: null });
  expect(run).not.toHaveBeenCalled();
});

it('withholds copy when the model identifies a possible mark or unclear independent use', async () => {
  const run = vi
    .fn()
    .mockResolvedValue({ response: { assessment: 'needs-review' } });
  const draft = emptySale('plausible-name.example', 'fixture');
  const { env } = fixture(draft);
  env.SALES_COPY_AI = { run } as Pick<Ai, 'run'>;
  const response = await salesCopyRequest(
    env,
    workspace,
    'WORKSPACE_0',
    'owner-fixture',
    draft.id,
  );
  expect(await response.json()).toEqual({ copy: null });
  expect(run).toHaveBeenCalledTimes(1);
});

it('withholds a potentially confusable internationalized name before model inference', async () => {
  const run = vi.fn();
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'xn--80ak6aa92e.example'),
  ).resolves.toBeNull();
  expect(run).not.toHaveBeenCalled();
});

it.each([
  'find the official help page using the leading zero reference code',
  'redirect their customers using leading zero tracking codes',
  'market a leading zero identifier to rights holders',
  'sort leading zero identifiers for Apple repair shops',
])(
  'rejects brand and targeting language even when the model accepts the name: %s',
  async (task) => {
    const run = vi
      .fn()
      .mockResolvedValue({ response: { ...modelReply, task } });
    await expect(
      generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
    ).rejects.toThrow(/grounded use/);
  },
);

it.each([
  'iphone-support.example',
  'slack-login.example',
  'paypa1-help.example',
])(
  'withholds a common recognizable reference before model inference: %s',
  async (name) => {
    const run = vi.fn();
    await expect(
      generateSalesCopy({ run } as Pick<Ai, 'run'>, name),
    ).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
  },
);

it('blocks an independently flagged draft even if the generator classified its use as generic', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: modelReply })
    .mockResolvedValueOnce({ response: { decision: 'needs-review' } });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).resolves.toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});

it('accepts a plural ending when the copy uses the whole spoken domain name', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      response: {
        assessment: 'generic-use',
        anchor: 'date',
        concept: 'a deadline calendar',
        audience: 'project teams',
        task: 'track due dates for customer handoffs',
        categories: ['productivity'],
      },
    })
    .mockResolvedValueOnce({ response: { decision: 'generic-use' } });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'due.date'),
  ).resolves.toMatchObject({
    description: expect.stringContaining('track due dates'),
  });
});
