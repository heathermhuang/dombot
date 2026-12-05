// Dutch telephone numbering plan, Annex 1 assigns 015 to Delft.
// https://zoek.officielebekendmakingen.nl/stcrt-2004-85-p10-SC64881.html
const delftCopy = {
  description:
    'Delft’s 015 area code makes this a fitting name for an independent local guide. Use it for a weekly roundup of markets, exhibitions and neighborhood events.',
  categories: ['Local events', 'Local guides'],
};

// Use these exact-name entries for reviewed, independent uses supported by
// the name itself. Keep affiliation, third-party targeting, and sale claims
// out of the copy. A similar spelling does not qualify for an entry.
export const reviewedSalesCopy: ReadonlyMap<
  string,
  { description: string; categories: string[] }
> = new Map([
  ['015.io', delftCopy],
  [
    '1024.io',
    {
      description:
        '1024 is two to the tenth power, a familiar number in binary computing. Build a toolkit for converting between binary and hexadecimal or calculating storage sizes in powers of two.',
      categories: ['Developer tools', 'Computing education'],
    },
  ],
  [
    'bargaining.ai',
    {
      description:
        'A name for an AI negotiation coach. Give buyers and sellers a place to rehearse counteroffers, compare concessions, and practice asking for better terms before a real conversation.',
      categories: ['Negotiation practice', 'AI coaching'],
    },
  ],
  [
    'broker.broker',
    {
      description:
        'A name for a property broker finder. Help buyers compare local brokers by neighborhood, property type, and the kinds of transactions they handle.',
      categories: ['Property search', 'Broker directory'],
    },
  ],
  [
    'due.date',
    {
      description:
        'A deadline calendar for small teams. See what is due this week, assign an owner to each client handoff, and send reminders before deadlines slip.',
      categories: ['Deadline tracking', 'Team planning'],
    },
  ],
  [
    'earlybird.io',
    {
      description:
        'A name for alerts that help people get in early. Let subscribers follow events and get a heads-up when tickets go on sale, registration opens, or a waitlist starts moving.',
      categories: ['Early access', 'Event alerts'],
    },
  ],
  [
    'holiday.holiday',
    {
      description:
        'A shared holiday planner for families and friends. Compare travel dates, put booking details in one itinerary, and decide together what to do each day.',
      categories: ['Trip planning', 'Shared itineraries'],
    },
  ],
  [
    'install.app',
    {
      description:
        'One memorable address for installing an app. Give software teams a page that sends visitors to the right app store or download for their device and shows them how to get started.',
      categories: ['App downloads', 'Software onboarding'],
    },
  ],
  [
    'okr.io',
    {
      description:
        'A workspace for Objectives and Key Results. Teams could choose a measurable result for each objective, assign an owner, and see at weekly check-ins which goals need attention.',
      categories: ['Goal tracking', 'Team planning'],
    },
  ],
  [
    'tapnote.com',
    {
      description:
        'A name for a one-tap notes app. Capture a thought, task, or reminder before it slips away, then sort those quick notes into lists when you have time.',
      categories: ['Note taking', 'Quick capture'],
    },
  ],
  [
    'stream.stream',
    {
      description:
        'A guide to live streams. Let viewers browse broadcasts by topic, save upcoming shows, and get reminders when the streams they follow go live.',
      categories: ['Live video', 'Broadcast schedules'],
    },
  ],
]);
