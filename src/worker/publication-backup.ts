import { retireBulkForRestore } from '../core/services/bulk-jobs';
import { hasSqliteTable } from '../shared/sqlite-schema';
import { parkioBackupSchema } from './parkio-backup';
import type { ParkioStore } from './parkio-store';
import { z } from 'zod';
import type { NotificationStore } from './notification-store';
import { coreMethods, method } from '../core/api';
import { MCP_NAMESPACE } from '../core/storage/names';
import { BundleError, parseBundle } from '../core/storage/bundle';
import {
  anyDraftSchema,
  isOwnerSite,
  type AnyDraft,
} from '../shared/owner-site';
import type { PublicationStore } from './publication-store';
import type { SalesStore } from './sales-store';
import {
  exportSales,
  hasSalesData,
  restoreSales,
  salesBackupSchema,
} from './sales-backup';

/** Host extension to the normal sealed export: draft selections travel, public
 * status never does. The existing root-key rotation script uses these methods. */
export function publicationBackupMethods(
  store: PublicationStore,
  v2WritesEnabled = true,
  sales?: SalesStore,
  parkio?: ParkioStore,
  notifications?: NotificationStore,
  managed = false,
) {
  return {
    exportData: method<'exportData'>(z.tuple([]), async () => {
      const text = await coreMethods.exportData.handler();
      const saved = await store.draft();
      return JSON.stringify(
        {
          ...JSON.parse(text),
          publicationDraft: saved.revision ? saved.draft : null,
          ...(sales ? { sales: await exportSales(sales) } : {}),
          ...(parkio && (await parkio.sources()).length
            ? { parkio: await parkio.backup() }
            : {}),
        },
        null,
        2,
      );
    }),
    importData: method<'importData'>(z.tuple([z.string()]), async (text) => {
      // Validate all incoming data BEFORE removing an existing public page.
      const bundle = parseBundle(text, {
        sales: true,
        parkio: !!parkio,
      }) as ReturnType<typeof parseBundle> & {
        publicationDraft?: unknown;
        sales?: unknown;
        parkio?: unknown;
      };
      const parkioBackup =
        bundle.parkio === undefined
          ? null
          : parkioBackupSchema.parse(bundle.parkio);
      if (parkio && !parkioBackup && (await parkio.sources()).length)
        throw new BundleError(
          'This backup has no Park.io inventory, but this portfolio has a saved Park.io source. Export a complete backup before restoring. Nothing was imported.',
        );
      let draft: AnyDraft | null = null;
      if (bundle.publicationDraft != null) {
        const parsed = anyDraftSchema.safeParse(bundle.publicationDraft);
        if (!parsed.success)
          throw new BundleError(
            'Invalid public portfolio draft in this backup. Nothing was imported.',
          );
        draft = parsed.data;
        if (isOwnerSite(draft) && draft.version === 2 && !v2WritesEnabled)
          throw new BundleError(
            'Enable the compatible owner site editor before restoring a v2 backup. Nothing was imported.',
          );
      }
      const salesBackup =
        bundle.sales === undefined
          ? null
          : salesBackupSchema.parse(bundle.sales);
      if (salesBackup && !sales)
        throw new BundleError(
          'The sales migration/runtime is required before restoring this backup. Nothing was imported.',
        );
      if (draft && isOwnerSite(draft) && draft.version === 3) {
        const presentations = new Map(
          draft.domainPresentations.map((d) => [d.id, d.domain]),
        );
        const listings = new Map(
          salesBackup?.drafts.map((d) => [d.id, d.domain]),
        );
        if (
          draft.salesLinks.some(
            (l) =>
              listings.get(l.listingId) !== presentations.get(l.presentationId),
          )
        )
          throw new BundleError(
            'Invalid v3 Sales-link identities. Nothing was imported.',
          );
      }
      if (sales && !salesBackup && (await hasSalesData(sales.db)))
        throw new BundleError(
          'This backup has no domain inquiry data, but this account already has domain inquiry data. Export a complete backup from the source account before restoring. Nothing was imported.',
        );
      const parkioRestore =
        parkio && parkioBackup
          ? await parkio.prepareRestore(parkioBackup)
          : null;
      if (sales)
        await restoreSales(
          sales,
          salesBackup ?? {
            version: 1,
            drafts: [],
            destinations: [],
            shop: null,
            leads: [],
            messages: [],
            events: [],
          },
        );
      if (managed) await retireBulkForRestore();
      await store.restore(draft);
      // Restored caches are data, never a fresh registrar-control observation.
      const namespaces = { ...bundle.namespaces };
      // A backup is never an authorization source for a hosted portfolio.
      if (managed) {
        namespaces[MCP_NAMESPACE] = {};
        // Never import pending targets, dispatch claims or ownerApproved,
        // even when the file came from the same portfolio.
        delete namespaces['bulk-jobs'];
        delete namespaces['single-renewals'];
      }
      if (sales && namespaces['registrar-domains'])
        namespaces['registrar-domains'] = Object.fromEntries(
          Object.entries(namespaces['registrar-domains']).map(
            ([key, value]) => {
              if (value && typeof value === 'object' && !Array.isArray(value)) {
                const row = value as { data?: unknown };
                if (
                  row.data &&
                  typeof row.data === 'object' &&
                  !Array.isArray(row.data)
                )
                  return [
                    key,
                    {
                      ...row,
                      fetchedAt: 0,
                      data: { ...row.data, lastSyncedAt: 0 },
                    },
                  ];
              }
              return [key, value];
            },
          ),
        );
      const result = await coreMethods.importData.handler(
        JSON.stringify({
          ...bundle,
          namespaces,
          sales: undefined,
          parkio: undefined,
        }),
      );
      if (parkioRestore && parkio) await parkio.db.batch(parkioRestore);
      if (
        notifications &&
        (await hasSqliteTable(notifications.db, 'notification_outbox'))
      )
        await notifications.baselineAfterRestore();
      return result;
    }),
  };
}
