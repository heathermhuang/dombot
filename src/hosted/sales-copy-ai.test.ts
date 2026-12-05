import { describe, expect, it, vi } from 'vitest';
import { emptySale } from '../shared/hosted-sales';
import { PROOF_HEADER } from '../shared/gateway-proof';
import { generateSalesCopy, salesCopyRequest } from './sales-copy-ai';

const domain = '017.io';
const listing = emptySale(domain, 'fixture');
const workspace = '11111111-1111-4111-8111-111111111111';
const modelReply = {
  assessment: 'generic-use',
  concept: 'a coding challenge site with leading zero puzzle codes',
  audience: 'students learning to program',
  task: 'open and compare solutions to daily coding exercises',
  categories: ['coding challenges', 'scoreboards'],
};
const copy = {
  description:
    'Coding challenge site with leading zero puzzle codes. Students learning to program could open and compare solutions to daily coding exercises.',
  categories: modelReply.categories,
};

function fixture(
  draft = listing,
  options: { budget?: boolean; found?: boolean } = {},
) {
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: modelReply })
    .mockResolvedValueOnce({
      response: { risk: false, fit: true, claimsSafe: true },
    });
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
          observation: `The numeric label 017 preserves its leading zero.`,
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

  it('retries unstructured generation once and still requires the independent review', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ response: '{"description":3}' })
      .mockResolvedValueOnce({ response: modelReply })
      .mockResolvedValueOnce({
        response: { risk: false, fit: true, claimsSafe: true },
      });
    await expect(
      generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
    ).resolves.toEqual(copy);
    expect(run).toHaveBeenCalledTimes(3);
  });
});

it('withholds two generically phrased proposals when the reviewer finds no fit', async () => {
  const generic = { ...modelReply, concept: 'an online file archive' };
  const weakFit = { risk: false, fit: false, claimsSafe: true };
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: generic })
    .mockResolvedValueOnce({ response: weakFit })
    .mockResolvedValueOnce({ response: generic })
    .mockResolvedValueOnce({ response: weakFit });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).resolves.toBeNull();
  expect(run).toHaveBeenCalledTimes(4);
});

it('revises an independently rejected weak fit without relaxing the review', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      response: { ...modelReply, concept: 'an online file archive' },
    })
    .mockResolvedValueOnce({
      response: { risk: false, fit: false, claimsSafe: true },
    })
    .mockResolvedValueOnce({ response: modelReply })
    .mockResolvedValueOnce({
      response: { risk: false, fit: true, claimsSafe: true },
    });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).resolves.toEqual(copy);
  expect(run).toHaveBeenCalledTimes(4);
  expect(run.mock.calls[2][1].messages[0].content).toContain(
    'more literal use',
  );
});

it('reads the independent model chat completion and requires the review flags to be strictly typed', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: modelReply })
    .mockResolvedValueOnce({
      choices: [
        { message: { content: '{"risk":false,"fit":true,"claimsSafe":true}' } },
      ],
    });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).resolves.toEqual(copy);
  expect(run.mock.calls[1][0]).not.toBe(run.mock.calls[0][0]);
});

it('renders clean headings and common abbreviations even when the model uses the wrong article', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      response: {
        ...modelReply,
        concept: 'an sleep tracker',
        audience: 'tv viewers',
        task: 'log the time they stop watching and go to sleep',
      },
    })
    .mockResolvedValueOnce({
      response: { risk: false, fit: true, claimsSafe: true },
    });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'sleep.example'),
  ).resolves.toMatchObject({
    description:
      'Sleep tracker. TV viewers could log the time they stop watching and go to sleep.',
  });
});

const sleepDiary = {
  assessment: 'generic-use',
  concept: 'a sleep diary',
  audience: 'people with insomnia',
  task: 'log bedtimes and wake times and compare their weekly routines',
  categories: ['sleep journaling'],
};
const clearReview = { risk: false, fit: true, claimsSafe: true };

it.each([
  'track sleep patterns to identify insomnia causes',
  'diagnose sleep apnea from a phone recording',
  'pinpoint the underlying reasons for their clinical symptoms',
  'monitor and treat their sleep disorders',
])(
  'rewrites an explicit health claim even if the reviewer misses it: %s',
  async (task) => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ response: { ...sleepDiary, task } })
      .mockResolvedValueOnce({ response: clearReview })
      .mockResolvedValueOnce({ response: sleepDiary })
      .mockResolvedValueOnce({ response: clearReview });
    await expect(
      generateSalesCopy({ run } as Pick<Ai, 'run'>, 'sleepy.ai'),
    ).resolves.toEqual({
      description:
        'Sleep diary. People with insomnia could log bedtimes and wake times and compare their weekly routines.',
      categories: ['sleep journaling'],
    });
    expect(run).toHaveBeenCalledTimes(4);
    expect(run.mock.calls[2][1].messages[0].content).toContain(
      'unsupported claim',
    );
    expect(run.mock.calls[2][1].messages[0].content).not.toContain(task);
  },
);

it('leaves the preview blank when the reviewer rejects an unsupported capability twice', async () => {
  const unproven = {
    ...sleepDiary,
    task: 'learn why they stay awake by comparing a few diary entries',
  };
  const rejected = { ...clearReview, claimsSafe: false };
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: unproven })
    .mockResolvedValueOnce({ response: rejected })
    .mockResolvedValueOnce({ response: unproven })
    .mockResolvedValueOnce({ response: rejected });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'sleepy.ai'),
  ).resolves.toBeNull();
  expect(run).toHaveBeenCalledTimes(4);
});

it('does not mistake a software debugging task for a medical claim', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      response: {
        ...sleepDiary,
        concept: 'a debug notebook',
        audience: 'developers',
        task: 'identify causes of failed builds from error logs',
        categories: [],
      },
    })
    .mockResolvedValueOnce({ response: clearReview });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'debug.test'),
  ).resolves.toMatchObject({
    description: expect.stringContaining('causes of failed builds'),
  });
});

it('requires the claim verdict before allowing otherwise safe copy', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: sleepDiary })
    .mockResolvedValueOnce({ response: { risk: false, fit: true } });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'sleepy.ai'),
  ).resolves.toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});

it('withholds copy when the independent review response is malformed', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: modelReply })
    .mockResolvedValueOnce({ response: {} });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).resolves.toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});

it.each([
  [
    'bargaining.ai',
    'an AI negotiation coach',
    'rehearse counteroffers before discussing a deal',
  ],
  [
    'new.institute',
    'a course launch toolkit',
    'plan and announce a first program',
  ],
  ['tapnote.com', 'a pocket note app', 'save a thought with one tap'],
  [
    '1080.io',
    'a 1080p export guide',
    'compare video presets for different devices',
  ],
  ['go.test', 'a group outing planner', 'choose a time to leave together'],
])(
  'generates specific copy for %s through both models without name configuration',
  async (domain, concept, task) => {
    const draft = emptySale(domain, 'fixture');
    const { env, run, fetch } = fixture(draft);
    run
      .mockReset()
      .mockResolvedValueOnce({
        response: {
          ...modelReply,
          concept,
          audience: 'small teams',
          task,
        },
      })
      .mockResolvedValueOnce({
        response: { risk: false, fit: true, claimsSafe: true },
      });
    const response = await salesCopyRequest(
      env,
      workspace,
      'WORKSPACE_0',
      'owner-fixture',
      draft.id,
    );
    const result = await response.json();
    expect(result.copy.description).toContain(task);
    expect(run).toHaveBeenCalledTimes(2);
    expect(JSON.parse(run.mock.calls[1][1].messages[1].content)).toMatchObject({
      domain,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0][0] as Request).method).toBe('GET');
  },
);

it('preserves published copy ahead of model inference', async () => {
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

it('keeps owner-authored copy ahead of model inference', async () => {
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
    ).resolves.toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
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
    .mockResolvedValueOnce({
      response: { risk: true, fit: true, claimsSafe: false },
    });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, domain),
  ).resolves.toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});

it('accepts a spoken domain idea with ordinary plural wording', async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      response: {
        assessment: 'generic-use',
        concept: 'a deadline calendar',
        audience: 'project teams',
        task: 'track due dates for customer handoffs',
        categories: ['productivity'],
      },
    })
    .mockResolvedValueOnce({
      response: { risk: false, fit: true, claimsSafe: true },
    });
  await expect(
    generateSalesCopy({ run } as Pick<Ai, 'run'>, 'due.date'),
  ).resolves.toMatchObject({
    description: expect.stringContaining('track due dates'),
  });
});
