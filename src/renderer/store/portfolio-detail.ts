import { domainKey } from '../../shared/account-key';
import { mergeDomainDetail } from '../../shared/creation-date';
import type { Domain, DombotApi, RegistrarName } from '../../shared/ipc';
import { isRateLimitMessage } from '../../shared/rate-limit';
import { DETAIL_PACE, DetailLane } from '../lib/detail-lane';

export interface PortfolioDetailView {
  enriched: Record<string, Domain>;
  enriching: Record<string, boolean>;
  detailAllLoading: boolean;
}

type UpdateView = (
  project: (view: PortfolioDetailView) => Partial<PortfolioDetailView>,
) => void;

interface DetailRead {
  key: string;
  account: string;
  domain: Domain;
  lane: DetailLane | null;
}

export function withoutAccountDetail<T>(
  rows: Record<string, T>,
  account: string,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(rows).filter(([key]) => !key.startsWith(account + ':')),
  );
}

export function discardAccountDetails(
  view: PortfolioDetailView,
  account: string,
) {
  return {
    enriched: withoutAccountDetail(view.enriched, account),
    enriching: withoutAccountDetail(view.enriching, account),
  };
}

/** Owns pending reads, pacing and the right to update renderer detail. */
export class PortfolioDetailLoader {
  private readonly pending = new Map<string, DetailRead>();
  private readonly failures = new Map<string, string>();
  private readonly lanes = new Map<string, DetailLane>();
  private fullRead: symbol | null = null;

  constructor(private readonly read: DombotApi['getDomainDetail']) {}

  invalidateAll(): void {
    this.pending.clear();
    this.failures.clear();
    this.fullRead = null;
    for (const lane of this.lanes.values()) lane.clear();
  }

  invalidateAccount(account: string): void {
    for (const [key, read] of this.pending) {
      if (read.account === account) this.pending.delete(key);
    }
    for (const [key, owner] of this.failures) {
      if (owner === account) this.failures.delete(key);
    }
    this.lanes.get(account)?.clear();
  }

  async loadAll(load: () => Promise<void>, update: UpdateView): Promise<void> {
    if (this.fullRead) return;
    const owner = Symbol();
    this.fullRead = owner;
    update(() => ({ detailAllLoading: true }));
    try {
      await load();
    } finally {
      if (this.fullRead === owner) {
        this.fullRead = null;
        update(() => ({ detailAllLoading: false }));
      }
    }
  }

  async enrich(
    domains: readonly Domain[],
    force: boolean,
    background: boolean,
    get: () => PortfolioDetailView,
    update: UpdateView,
  ): Promise<void> {
    const todo: DetailRead[] = [];
    for (const domain of domains) {
      const key = domainKey(domain);
      const existing = this.pending.get(key);
      if (existing) {
        if (!background) existing.lane?.promote(key);
        continue;
      }
      // Departed and imported rows do not have a registrar to ask.
      if (domain.departed || domain.source === 'imported' || !domain.domainName)
        continue;
      if (
        !force &&
        (domain.nameservers.length ||
          get().enriched[key] ||
          this.failures.has(key))
      )
        continue;
      const account = domain.accountId ?? domain.registrar;
      const read = {
        key,
        account,
        domain,
        lane: this.laneFor(account, domain.registrar as RegistrarName),
      };
      this.pending.set(key, read);
      todo.push(read);
    }
    if (!todo.length) return;

    update((view) => {
      const enriching = { ...view.enriching };
      for (const read of todo) enriching[read.key] = true;
      return { enriching };
    });

    const paced = todo.filter((read) => read.lane);
    const free = todo.filter((read) => !read.lane);
    let next = 0;
    const worker = async () => {
      while (next < free.length)
        await this.enrichOne(free[next++], force, background, update);
    };
    // Urgent reads join the front of a lane, so queue the last row first.
    const queued = background ? paced : paced.reverse();
    await Promise.all([
      ...queued.map((read) => this.enrichOne(read, force, background, update)),
      ...Array.from({ length: Math.min(6, free.length) }, worker),
    ]);
  }

  private laneFor(
    account: string,
    registrar: RegistrarName,
  ): DetailLane | null {
    const pace = DETAIL_PACE[registrar];
    if (!pace) return null;
    let lane = this.lanes.get(account);
    if (!lane) {
      lane = new DetailLane(pace);
      this.lanes.set(account, lane);
    }
    return lane;
  }

  private async enrichOne(
    request: DetailRead,
    force: boolean,
    background: boolean,
    update: UpdateView,
  ): Promise<void> {
    const { domain, key, lane, account } = request;
    const owns = () => this.pending.get(key) === request;
    if (!owns()) return;
    const read = (cacheOnly = false) =>
      this.read(
        domain.registrar as RegistrarName,
        domain.domainName,
        force,
        domain.accountId,
        cacheOnly,
      );
    try {
      let detail: Partial<Domain> | null;
      if (lane) {
        detail = force ? null : await read(true);
        if (!owns()) return;
        detail ??= await lane.run(key, () => read(), !background);
      } else detail = await read();
      if (!owns()) return;
      if (detail) {
        const merged = mergeDomainDetail(domain, detail);
        update((view) => ({ enriched: { ...view.enriched, [key]: merged } }));
      } else this.failures.set(key, account);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (owns() && !isRateLimitMessage(message))
        this.failures.set(key, account);
    } finally {
      if (owns()) {
        this.pending.delete(key);
        update((view) => {
          const enriching = { ...view.enriching };
          delete enriching[key];
          return { enriching };
        });
      }
    }
  }
}
