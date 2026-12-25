import { SQLITE_TABLE_NAMES_QUERY } from '../shared/sqlite-schema';
import {
  hold,
  QaHold,
  quoteQaIdentifier,
  type QaRun,
} from './production-import-qa-contract';

const nativeMethods = [
  'getImportedDomains',
  'getDomainEvents',
  'getManualPrices',
  'exportData',
] as const;
type NativeMethod = (typeof nativeMethods)[number] | 'renewalEvidence';
type Row = Record<string, unknown>;
type ReadSql = (statement: string) => Promise<Row[]>;
type ReadWorker = (method: NativeMethod) => Promise<unknown>;

const idleNamespaces = ['meta', 'settings'];
const allowedNamespaces = new Set([
  ...idleNamespaces,
  'renewal-evidence',
  'renewal-evidence-options',
  'imported-domains',
  'domain-events',
  'domain-notes',
  'domain-prices',
  'mcp-generation',
]);

function matchingDocuments(documents: readonly Row[], namespace: string) {
  return documents.filter((document) => document.ns === namespace).length;
}

function assertNotes(
  result: unknown,
  documents: readonly Row[],
  domain: string,
  createdAt: number,
  expiresAt: number,
) {
  hold(typeof result === 'string');
  let exported: { namespaces?: Record<string, Record<string, unknown>> };
  try {
    exported = JSON.parse(result as string);
  } catch {
    throw new QaHold('notes_inspection_unavailable');
  }
  const records = exported.namespaces?.['renewal-evidence'] ?? {};
  const key = JSON.stringify([null, '', domain]);
  hold(
    typeof records === 'object' &&
      !Array.isArray(records) &&
      Object.keys(records).length ===
        matchingDocuments(documents, 'renewal-evidence'),
  );
  for (const [k, rows] of Object.entries(records)) {
    hold(k === key && Array.isArray(rows) && rows.length <= 1);
    for (const row of rows as Record<string, unknown>[]) {
      hold(
        row &&
          Object.keys(row).sort().join(',') === 'amount,at,currency,kind' &&
          row.kind === 'paid' &&
          row.currency === 'USD' &&
          (row.amount === 18.95 || row.amount === 21.75) &&
          typeof row.at === 'number' &&
          row.at % 86400000 === 0 &&
          row.at >= Math.floor(createdAt / 86400000) * 86400000 &&
          row.at <= expiresAt,
      );
    }
  }
  const notes = exported.namespaces?.['domain-notes'] ?? {};
  hold(
    notes &&
      typeof notes === 'object' &&
      !Array.isArray(notes) &&
      Object.keys(notes).length ===
        matchingDocuments(documents, 'domain-notes'),
  );
  for (const [id, value] of Object.entries(notes)) {
    const note = value as { id?: unknown; domain?: unknown; text?: unknown };
    hold(
      note &&
        typeof note === 'object' &&
        note.id === id &&
        note.domain === domain &&
        typeof note.text === 'string',
    );
  }
}

function assertNativeRead(
  method: NativeMethod,
  result: unknown,
  documents: readonly Row[],
  domain: string,
  createdAt: number,
  expiresAt: number,
) {
  if (method === 'exportData') {
    assertNotes(result, documents, domain, createdAt, expiresAt);
    return;
  }
  if (method === 'getDomainEvents') {
    hold(
      Array.isArray(result) &&
        result.every((event) => event.domain === domain) &&
        result.length === matchingDocuments(documents, 'domain-events'),
    );
    return;
  }
  const namespace =
    method === 'getImportedDomains' ? 'imported-domains' : 'domain-prices';
  hold(
    result &&
      typeof result === 'object' &&
      Object.keys(result).every((key) => key === domain) &&
      Object.keys(result).length === matchingDocuments(documents, namespace),
  );
}

/** Check quiescence and readback before any QA tenant retirement. */
export async function inspectQaTenant(
  run: Pick<
    QaRun,
    'domain' | 'worker_delete_attempted_at' | 'created_at' | 'expires_at'
  >,
  workerPresent: boolean,
  sql: ReadSql,
  readWorker?: ReadWorker,
): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const tables = await sql(SQLITE_TABLE_NAMES_QUERY);
    const names = tables.map((table) => String(table.name));
    if (!names.length) return;
    if (names.includes('root_request_leases')) {
      const leases = await sql('SELECT count(*) n FROM root_request_leases');
      if (Number(leases[0].n) > 0) {
        if (attempt === 5) throw Error('requests_not_drained');
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
    }

    const presence = names.filter(
      (name) =>
        !['docs', 'd1_migrations', 'publication_dependencies'].includes(name),
    );
    if (presence.length) {
      const rows = await sql(
        'SELECT ' +
          presence
            .map(
              (name, i) =>
                'EXISTS(SELECT 1 FROM ' +
                quoteQaIdentifier(name) +
                ' LIMIT 1) AS c' +
                i,
            )
            .join(','),
      );
      hold(presence.every((_name, i) => Number(rows[0]['c' + i]) === 0));
    }

    const documents = names.includes('docs')
      ? await sql('SELECT ns,key FROM docs')
      : [];
    for (const document of documents) {
      hold(allowedNamespaces.has(String(document.ns)));
      // Ordinary renderer reads can initialize the tenant-local MCP minimum.
      // The guard still checks every authorization table and other namespace.
      if (document.ns === 'mcp-generation') hold(document.key === 'minimum');
      if (document.ns === 'renewal-evidence')
        hold(document.key === JSON.stringify([null, '', run.domain]));
      if (document.ns === 'renewal-evidence-options')
        hold(document.key === 'options');
      if (['imported-domains', 'domain-prices'].includes(String(document.ns)))
        hold(document.key === run.domain);
    }

    if (
      !workerPresent &&
      !run.worker_delete_attempted_at &&
      documents.some(
        (document) => !idleNamespaces.includes(String(document.ns)),
      )
    )
      throw Error('inspection_unavailable');
    if (
      documents.some(
        (d) =>
          d.ns === 'renewal-evidence-options' || d.ns === 'renewal-evidence',
      )
    ) {
      if (!readWorker && !run.worker_delete_attempted_at)
        throw new QaHold('inspection_unavailable');
      if (
        readWorker &&
        matchingDocuments(documents, 'renewal-evidence-options')
      ) {
        const inbox = (await readWorker('renewalEvidence')) as Record<
          string,
          unknown
        >;
        hold(
          inbox &&
            Object.keys(inbox).sort().join(',') === 'pending,watching' &&
            Array.isArray(inbox.pending) &&
            !inbox.pending.length &&
            Array.isArray(inbox.watching) &&
            !inbox.watching.length,
        );
      }
    }
    if (readWorker)
      for (const method of nativeMethods)
        assertNativeRead(
          method,
          await readWorker(method),
          documents,
          run.domain,
          run.created_at,
          run.expires_at,
        );
    return;
  }
}
