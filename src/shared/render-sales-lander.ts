import { inquiryRoleLabels } from './inquiry-identity';
import { publicDomainPath } from './public-publishing-links';
import {
  listingPriceIsCurrent,
  publishedSaleSchema,
  salePriceLabel,
  type PublishedSale,
} from './hosted-sales';
import { salesFormScriptPath } from './sales-form-script';
import { salesListingMetadata } from './sales-listing-metadata';
import { salesListingStyles } from './sales-listing-style';
import { publicPageStyles } from './public-page-style';
import { validateSalesDestination } from './sales-provider';
import { escapeHtml } from './html-escape';

export const salesEscape = (value: unknown) => escapeHtml(String(value ?? ''));
export const salesHeaders = {
  'Cache-Control': 'no-store',
  // Keep native POST Origin intact while withholding private paths across origins.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'unsafe-inline'; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
export function salesPage(
  title: string,
  content: string,
  withForms = true,
  canonicalUrl?: string,
  listing?: {
    metadata?: ReturnType<typeof salesListingMetadata>;
    hasForm: boolean;
  },
): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${canonicalUrl && !listing?.metadata ? `<link rel="canonical" href="${salesEscape(canonicalUrl)}">` : ''}${withForms ? `<script src="${salesFormScriptPath}" defer></script>` : ''}<title>${salesEscape(listing?.metadata?.title ?? `${title} · domains.domains`)}</title>${listing?.metadata?.head ?? ''}<style>${publicPageStyles}
.layout{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(340px,.95fr);gap:clamp(40px,6vw,88px);align-items:start;padding:64px 0 56px}.domain-intro{padding:14px 0}.domain-title{font-size:clamp(38px,5.5vw,68px);line-height:1.08;letter-spacing:-.055em;margin:0 0 28px;text-wrap:balance}.domain-intro .eyebrow{margin-bottom:24px}.description{font-size:17px;line-height:1.75;max-width:48ch;white-space:pre-line;margin:0 0 24px;color:var(--muted)}.contact-name{padding-top:24px;border-top:1px solid var(--line);max-width:48ch;font-size:13px;color:var(--muted)}.panel{padding:32px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:0 12px 40px rgb(24 53 41 / .04)}.inquiry-heading{border-bottom:1px solid var(--line);margin-bottom:26px;padding-bottom:24px}.inquiry-heading .eyebrow{margin-bottom:8px}.price{font-size:clamp(27px,3vw,36px);line-height:1.2;font-weight:600;letter-spacing:-.035em;font-variant-numeric:tabular-nums;margin:0}.panel h2{font-size:21px;margin:0 0 20px}.panel .note{line-height:1.65}.contact-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}.contact-fields label{margin-top:0}label{display:block;font-size:13px;font-weight:500;margin:20px 0 8px}input,textarea,select{display:block;width:100%;min-height:46px}textarea{min-height:108px;resize:vertical}.buyer-context{border-top:1px solid var(--line);margin-top:24px;padding-top:18px}.buyer-context p{font-size:13px;margin:6px 0 14px;color:var(--muted)}.field-optional{float:right;font-weight:400;font-size:12px;color:var(--muted)}.inquiry-disclosure{border-top:1px solid var(--line);padding-top:14px}.email-hint{font-size:12px;color:var(--muted);line-height:1.6;margin:10px 0 20px}.panel form>button{width:100%;margin:12px 0 0}.panel form>button.secondary{margin-top:10px}.secondary{background:var(--subtle);color:var(--ink);border-color:var(--line)}.cf-turnstile{margin-top:20px;max-width:100%;min-width:0}.cf-turnstile iframe{max-width:100%}[data-challenge-status]{margin:12px 0 0}.flow,.conversation{max-width:720px;margin:28px auto 36px}.flow h1,.conversation h1{font-size:clamp(27px,4vw,38px);margin:0 0 14px}.flow .panel,.conversation .panel{padding:18px}.flow>form.panel{margin-top:16px}.flow>form.panel label{margin-top:12px}.flow ol{padding-left:22px}.flow li{margin:12px 0;color:var(--muted)}.receipt{font-size:12px;color:var(--muted);overflow-wrap:anywhere}.conversation .message{padding:12px 16px;background:var(--surface);border:1px solid var(--line);border-radius:10px;margin:16px 0;white-space:pre-wrap;overflow-wrap:anywhere}.message p{margin:0}.message-meta{font-size:12px;color:var(--muted);margin-bottom:10px}.conversation form{border-top:1px solid var(--line);margin-top:32px;padding-top:8px}.conversation form button,.flow button,.flow .cta{margin-top:18px}.note{line-height:1.65}.error{padding:14px 16px;background:#fff0e6;color:#6c3820;border:1px solid #dfc0a9;border-radius:7px;font-size:14px}.hp{position:absolute;left:-10000px}.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px;border-top:1px solid var(--line);padding:28px 0}.steps p{font-size:13px;line-height:1.75;color:var(--muted);margin:0}.steps strong{display:inline-block;color:var(--ink);font-weight:600;margin-bottom:6px}.published-backlinks{display:flex;gap:12px 24px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:24px;font-size:13px}.published-backlinks a{min-height:44px;display:inline-flex;align-items:center}.ledger{width:100%;border-collapse:collapse;margin-top:24px}.ledger td,.ledger th{padding:20px 12px;border-bottom:1px solid var(--line);text-align:left;overflow-wrap:anywhere}.ledger th{font-size:12px;color:var(--muted);font-weight:500}.ledger td:first-child a{font-weight:600;text-decoration:none}.shop-search{margin:28px 0}.shop-search-row{display:flex;gap:12px;align-items:center}.shop-search-row button{margin:0;flex-shrink:0}.shop-filters{margin-top:16px}.shop-filters summary,summary{min-height:44px;cursor:pointer;padding:10px 0;font-size:14px;color:var(--accent)}.shop-filter-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 16px}.shop-results{font-size:13px;color:var(--muted)}.shop-mobile-mode{display:none}
.inquiry-intent{border:0;margin:14px 0 4px;padding:0}.inquiry-intent legend{font-weight:600}.inquiry-intent label{display:inline-flex;align-items:center;min-height:44px;gap:8px;margin:0 16px 0 0}.inquiry-intent input{width:auto;min-height:0;margin:0}form:has(.inquiry-intent input[value="question"]:checked) .inquiry-amount{display:none}
@media(max-width:1100px){.buyer-context .contact-fields{grid-template-columns:minmax(0,1fr);gap:0}.buyer-context .contact-fields label{margin-top:20px}}
@media(max-width:760px){.layout{grid-template-columns:minmax(0,1fr);gap:28px;padding:36px 0}.domain-intro{padding:0}.domain-title{font-size:clamp(35px,7.8vw,52px);margin-bottom:20px}.domain-intro .eyebrow{margin-bottom:16px}.description{font-size:16px;margin-bottom:16px}.contact-name{padding-top:16px;margin-bottom:0}.panel{padding:24px}.steps{grid-template-columns:1fr;gap:22px;padding-block:26px}.steps p{max-width:55ch}.shop-filter-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.shop-mobile-mode{display:block;font-size:12px}.ledger th:nth-child(3),.ledger td:nth-child(3){display:none}.flow,.conversation{margin:36px auto}.flow .panel{padding:24px}}
@media(max-width:420px){.panel{padding:22px 18px}.contact-fields{grid-template-columns:minmax(0,1fr);gap:18px}.inquiry-heading{padding-bottom:20px;margin-bottom:22px}.domain-title{font-size:clamp(31px,8vw,38px)}.shop-search-row{gap:8px}.shop-search-row button{padding-inline:14px}}
@media(prefers-color-scheme:dark){.panel{box-shadow:none}.error{background:#452c20;color:#f5d9c2;border-color:#77523b}}

${listing ? salesListingStyles : ''}</style></head><body><a class="skip-link" href="#main-content">Skip to content</a><header class="public-header">${withForms ? '<a class="wordmark" href="https://domains.domains" rel="noreferrer">domains.domains</a>' : '<span class="wordmark">domains.domains</span>'}<span class="header-context">Domain inquiries</span></header><main id="main-content" tabindex="-1">${(listing ? listing.hasForm : withForms) ? '<noscript><p>JavaScript is required to complete the security check and submit forms.</p></noscript>' : ''}${content}</main><footer class="public-footer"><p class="attribution">Published with domains.domains · <a href="https://domains.domains/source" rel="noreferrer">Source · AGPL</a>${listing ? '' : '<br>domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot" rel="noreferrer">aoxborrow/dombot</a>.'}</p></footer></body></html>`;
}
export function renderSalesLander(
  value: PublishedSale,
  base: string,
  sitekey: string | null,
  options: {
    privacyUrl?: string;
    backlinks?: { label: string; url: string }[];
    preview?: boolean;
    previewSource?: 'current-edits';
    error?: string;
    fields?: Record<string, string>;
    inquiryPath?: string;
    providerPath?: string;
    revisionConflict?: boolean;
    invalidField?: string;
    canonicalUrl?: string;
  } = {},
): string {
  const s = publishedSaleSchema.parse(value),
    e = salesEscape,
    fields = options.fields ?? {};
  const destination = s.destination
    ? validateSalesDestination(
        s.destination.provider,
        s.destination.url,
        s.domain,
      )
    : null;
  const invalid = (name: string) =>
    options.invalidField === name
      ? ' aria-invalid="true" aria-errormessage="inquiry-error" autofocus'
      : '';
  const offerCurrency =
    s.publicPrice?.currency ?? s.publicMinimumOffer?.currency ?? 'USD';
  const question = s.allowQuestions || s.mode === 'inquiry';
  const chooseIntent = s.mode === 'offer' && question;
  const makingOffer = fields.intent === 'offer' || Boolean(fields.amount);
  const offerChoice = chooseIntent
    ? `<fieldset class="inquiry-intent"><legend>How would you like to get in touch?</legend><label><input type="radio" name="intent" value="question"${makingOffer ? '' : ' checked'}> Ask a question</label><label><input type="radio" name="intent" value="offer"${makingOffer ? ' checked' : ''}> Make an offer</label></fieldset>`
    : '';
  const form =
    sitekey && !options.preview
      ? `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=salesChallengeReady" defer></script><form method="post" aria-describedby="inquiry-confirmation" action="${e(options.inquiryPath ?? `${publicDomainPath(base, s.domain)}/inquiries`)}"><p class="note" id="inquiry-confirmation">After sending, confirm your email so the domain owner can reply.</p><input type="hidden" name="observedRevision" value="${e(s.revision)}"><input type="hidden" name="idempotencyKey" value="${crypto.randomUUID()}">${offerChoice}<div class="contact-fields"><div><label for="name">Full name</label><input id="name" name="name"${invalid('name')} value="${e(fields.name)}" maxlength="100" autocomplete="name" required></div><div><label for="email">Email</label><input aria-describedby="email-hint" id="email" name="email"${invalid('email')} value="${e(fields.email)}" type="email" maxlength="254" autocomplete="email" required></div></div><p class="email-hint" id="email-hint">Use an address where you can receive our confirmation email.</p>${s.mode === 'offer' ? `<div class="inquiry-amount"><label for="offer">Your offer (${e(offerCurrency)})</label><input id="offer" name="amount"${invalid('amount')}${s.publicMinimumOffer ? ' aria-describedby="minimum-offer"' : ''} value="${e(fields.amount)}" inputmode="decimal" pattern="[0-9]+([.][0-9]+)?"><input type="hidden" name="currency" value="${e(offerCurrency)}"></div>` : ''}<label for="message">Message${s.mode === 'offer' ? ' (optional with an offer)' : ''}</label><textarea placeholder="What would you like to know about this domain?" id="message" name="message"${invalid('message')} maxlength="4000" ${s.mode === 'offer' ? '' : 'required'}>${e(fields.message)}</textarea><details class="buyer-context"${fields.profileUrl || fields.company || fields.companyWebsite || fields.inquiryRole ? ' open' : ''}><summary>Professional details · optional</summary><p>A profile or company website gives your inquiry useful context.</p><label for="profileUrl">LinkedIn or professional profile <span class="field-optional">Optional</span></label><input id="profileUrl" name="profileUrl"${invalid('profileUrl')} value="${e(fields.profileUrl)}" type="url" maxlength="500" placeholder="https://www.linkedin.com/in/…" autocomplete="url"><div class="contact-fields"><div><label for="company">Company or organization <span class="field-optional">Optional</span></label><input id="company" name="company"${invalid('company')} value="${e(fields.company)}" maxlength="150" autocomplete="organization"></div><div><label for="companyWebsite">Company website <span class="field-optional">Optional</span></label><input id="companyWebsite" name="companyWebsite"${invalid('companyWebsite')} value="${e(fields.companyWebsite)}" type="url" maxlength="500" placeholder="https://…"></div></div><label for="inquiryRole">I’m inquiring <span class="field-optional">Optional</span></label><select id="inquiryRole" name="inquiryRole"${invalid('inquiryRole')}><option value="">Select an option</option>${Object.entries(
          inquiryRoleLabels,
        )
          .map(
            ([value, label]) =>
              `<option value="${value}"${fields.inquiryRole === value ? ' selected' : ''}>${e(label)}</option>`,
          )
          .join(
            '',
          )}</select></details><div class="hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div><div class="cf-turnstile" data-sitekey="${e(sitekey)}" data-action="sales-inquiry"></div><p class="note" data-challenge-status role="status">Complete the security check to send.</p>${chooseIntent ? '<button data-challenge-submit disabled>Send inquiry</button>' : s.mode === 'offer' ? '<button data-challenge-submit disabled name="intent" value="offer">Send offer</button>' : '<button data-challenge-submit disabled name="intent" value="question">Send inquiry</button>'}<p class="note inquiry-disclosure">Next: confirm your email, then continue the conversation. Your contact and profile details, IP address, browser and approximate IP location are recorded and shared privately with the domain owner. Email confirmation does not verify identity. Sending an inquiry does not commit you to a purchase. <a href="${e(options.privacyUrl ?? 'https://domains.domains/privacy')}" rel="noreferrer">Privacy Policy</a>.</p></form>`
      : `<p class="note">${options.preview ? 'Preview only. Inquiry submission is disabled here.' : 'Direct inquiries are temporarily unavailable.'}</p>`;
  const providerListing = s.mode === 'buy-now' || s.mode === 'external';
  const provider = destination && providerListing ? s.destination : null;
  const providerLabels = {
    buy: 'Buy through',
    offer: 'Make an offer at',
    view: 'View on',
  };
  const priceExpired = Boolean(
    !options.preview &&
    options.canonicalUrl &&
    s.publicPrice &&
    !listingPriceIsCurrent(s),
  );
  const providerIntent =
    priceExpired &&
    (s.providerIntent === 'buy' || (s.mode === 'buy-now' && !s.providerIntent))
      ? 'view'
      : s.providerIntent;
  const providerLabel = providerIntent
    ? providerLabels[providerIntent]
    : 'Continue to';
  const inquiryTitle =
    s.mode === 'offer' && !question ? 'Make an offer' : 'Get in touch';
  const showInquiry = question || s.mode === 'offer';
  const providerAction =
    provider && destination
      ? `<a class="cta" href="${e(options.preview ? destination : (options.providerPath ?? `${publicDomainPath(base, s.domain)}/provider`))}" rel="noreferrer noopener">${providerLabel} ${e(provider.provider)}</a>
       <p class="note provider-note">Payment and transfer handled by ${e(provider.provider)}. Terms and any additional charges are shown there. ${provider.check === 'manual' ? 'Owner-provided link; availability is checked by the provider.' : ''}</p>`
      : '';
  const inquiry = !showInquiry
    ? ''
    : providerListing
      ? `<details class="secondary-inquiry"${options.error ? ' open' : ''}><summary>Ask a question</summary>${form}</details>`
      : form;
  const steps = provider
    ? [
        [
          'Continue to the provider',
          'Check the domain and current terms there.',
        ],
        [
          'Review provider terms',
          'The provider handles payment and any additional charges.',
        ],
        [
          'Follow the transfer instructions',
          'The provider explains the next steps.',
        ],
      ]
    : [
        [
          s.mode === 'offer'
            ? question
              ? 'Send your offer or question'
              : 'Send your offer'
            : 'Send your inquiry',
          'Tell the domain owner what you have in mind.',
        ],
        [
          'Confirm your email',
          'Open the confirmation email to start the conversation.',
        ],
        [
          'Continue the conversation',
          'Open the private link in your email to read messages and reply.',
        ],
      ];
  const expiredPriceHint = provider
    ? 'Confirm the current price with the provider.'
    : question
      ? 'Ask the domain owner for current terms.'
      : 'The previous asking price has expired.';
  const price = priceExpired
    ? `<p class="note">${expiredPriceHint}</p>`
    : s.publicPrice
      ? `<div class="inquiry-heading"><p class="eyebrow">${s.mode === 'offer' || s.providerIntent === 'offer' ? 'Asking price' : 'Listed price'}</p><p class="price">${e(salePriceLabel(s.publicPrice))}</p></div>`
      : s.mode === 'inquiry' && (sitekey || options.preview)
        ? '<div class="inquiry-heading inquiry-price"><p class="eyebrow">Asking price</p><p class="price">Request price</p></div>'
        : '';
  const minimumOffer =
    s.mode === 'offer' && s.publicMinimumOffer
      ? `<p class="note" id="minimum-offer">Offers start at ${e(salePriceLabel(s.publicMinimumOffer))}.${question ? ' You can still ask a question.' : ''}</p>`
      : '';
  const shortcutLabel = provider
    ? providerIntent === 'offer'
      ? 'Review offer options'
      : providerIntent === 'buy' || (s.mode === 'buy-now' && !providerIntent)
        ? 'Review purchase options'
        : 'View listing details'
    : s.mode === 'offer'
      ? question
        ? 'Ask a question or make an offer'
        : 'Make an offer'
      : 'Ask about this domain';
  const shortcut =
    !options.preview && (provider || (showInquiry && sitekey))
      ? `<a class="cta listing-action-shortcut" href="#listing-action"><span class="listing-action-shortcut-label">${shortcutLabel}</span><span aria-hidden="true">↓</span></a>`
      : '';
  const identity = `<section class="listing-identity">
    <div class="listing-specimen">

      <div><h1>${e(s.displayName).replaceAll('.', '.<wbr>')}</h1>
      ${s.displayName !== s.domain ? `<p class="canonical-domain">${e(s.domain)}</p>` : ''}</div>
    </div>
    ${shortcut}
    ${s.description ? `<p class="description">${e(s.description)}</p>` : ''}
    ${s.sellerDisplayName ? `<p class="contact-name">Contact ${e(s.sellerDisplayName)}</p>` : ''}
  </section>`;
  const action = `<section class="panel listing-action" id="listing-action" tabindex="-1" aria-label="Domain inquiry">
    ${options.error ? `<p id="inquiry-error" role="alert" ${options.revisionConflict ? 'data-sales-revision-conflict="true"' : ''} class="error">${e(options.error)}</p>` : ''}
    ${price}<h2>${providerListing ? 'Provider listing' : inquiryTitle}</h2>
    ${minimumOffer}${providerAction}${inquiry}
  </section>`;
  const process =
    provider || (showInquiry && sitekey && !options.preview)
      ? `<details class="listing-process"><summary>What happens next</summary><ol role="list">${steps.map(([title, detail]) => `<li><strong>${title}</strong><p>${detail}</p></li>`).join('')}</ol></details>`
      : '';
  const inlineProcess = Boolean(process && !providerListing);
  const backlinks =
    options.backlinks?.length && !options.preview
      ? `<nav class="published-backlinks" aria-label="Published owner and collections">${options.backlinks.map((l) => `<a href="${e(l.url)}">${e(l.label)}</a>`).join('')}</nav>`
      : '';
  return salesPage(
    s.domain,
    `${
      options.preview
        ? `<p class="draft-source">Private preview · ${options.previewSource === 'current-edits' ? 'Current edits' : 'Saved draft'}</p>`
        : ''
    }<div class="listing-layout${inlineProcess ? ' listing-with-intake' : ''}">${identity}${action}${inlineProcess ? process : ''}</div>${inlineProcess ? '' : process}${backlinks}`,
    !options.preview,
    options.preview ? undefined : options.canonicalUrl,
    {
      hasForm: Boolean(showInquiry && sitekey && !options.preview),
      metadata:
        !options.preview && options.canonicalUrl
          ? salesListingMetadata(s, options.canonicalUrl)
          : undefined,
    },
  );
}
