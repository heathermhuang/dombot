import { publicPageStyles } from '../shared/public-page-style';
import { publicHeaders } from '../shared/render-portfolio';

/** Owner-neutral recovery on canonical, alias and custom portfolio hosts. */
export function missingProfile(status: 404 | 503 = 404, method = 'GET') {
  const title =
    status === 404
      ? 'Portfolio not found'
      : 'Portfolio temporarily unavailable';
  const detail =
    status === 404
      ? 'Check the address or open buyer help to find a published domain.'
      : 'Try this address again later.';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Domains.Domains</title><style>${publicPageStyles}</style></head><body><header class="public-header"><a class="wordmark" href="https://domains.domains/">domains.domains</a></header><main><h1>${title}</h1><p>${detail}</p><p><a href="https://domains.domains/help">Buyer help</a></p></main></body></html>`;
  return new Response(method === 'HEAD' ? null : html, {
    status,
    headers: {
      ...publicHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
