import { readBoundedUtf8 } from './bounded-utf8';

// A proxy, broken endpoint or web server can also return HTTP 404. Only
// a registry RDAP error document is evidence about the queried name.
export async function registryNotFound(response: Response): Promise<boolean> {
  if (response.status !== 404) return false;
  const mime = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  if (mime !== 'application/rdap+json' && mime !== 'application/json') {
    await response.body?.cancel().catch(() => undefined);
    return false;
  }
  try {
    const doc = JSON.parse(await readBoundedUtf8(response.body, 65536));
    return (
      doc?.errorCode === 404 &&
      !doc.ldhName &&
      (mime === 'application/rdap+json' ||
        (Array.isArray(doc.rdapConformance) &&
          doc.rdapConformance.includes('rdap_level_0')))
    );
  } catch {
    return false;
  }
}
