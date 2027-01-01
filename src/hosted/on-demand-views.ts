import {
  CONNECTION_RESULT_HEADER,
  CONNECTION_RESULT_CONTRACT,
} from '../shared/connection-contract';
import { registrars, type RegistrarName } from '@aoxborrow/registrar-client';
import { escapeHtml as e } from '../shared/html-escape';
import { workspacePage } from './views';
import { REGISTRAR_HELP } from '../shared/registrar-help';
import { MARKET_CREDENTIAL_FIELDS } from '../shared/market-credentials';
import type { MarketId } from '../shared/markets';

export const onboardingScriptPath = '/auth/portfolio-start.js';
export const onboardingScript = `
// After activation the same workspace path serves a different document.
function openPortfolio(base,hash=''){
 const target=base+'/'+hash;
 if(location.pathname===base+'/'&&!location.search){
   history.replaceState(null,'',target);
   location.reload();
 }else location.assign(target);
}
for(const form of document.querySelectorAll('[data-first-market]')){form.addEventListener('submit',async event=>{event.preventDefault();if(!form.reportValidity())return;const button=form.querySelector('button'),status=form.querySelector('[role=status]');button.disabled=true;status.textContent='Preparing your portfolio and connecting marketplace…';try{const credentials=Object.fromEntries(new FormData(form));const response=await fetch(form.action,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({args:[form.dataset.market,credentials]})});const result=await response.json();if(!response.ok)throw Error(result.error||'Connection could not complete. Please retry.');openPortfolio(form.dataset.base,'#/settings?tab=markets');}catch(error){status.textContent=error.message;button.disabled=false;}});}
const form=document.querySelector('[data-first-registrar]');
if(form){
 const select=form.querySelector('select[name=registrar]'),status=form.querySelector('[role=status]'),button=form.querySelector('button[type=submit]');
 const update=()=>{for(const group of form.querySelectorAll('fieldset[data-registrar]')){const active=group.dataset.registrar===select.value;group.hidden=!active;group.disabled=!active;}button.disabled=!select.value;};
 select.addEventListener('change',update);update();
 const stop=form.querySelector('[data-stop-wait]');
 let timer, busy=false, leaving=false;
 function lock(value){
   busy=value;
   select.disabled=value;
   button.disabled=value||!select.value;
   for(const group of form.querySelectorAll('fieldset[data-registrar]'))
     group.disabled=value||group.dataset.registrar!==select.value;
 }
 function cancel(){
   if(timer===undefined)return;
   clearTimeout(timer);
   timer=undefined;
   stop.hidden=true; button.hidden=false;
   status.textContent='Automatic checks stopped. Review your key and secret.';
   lock(false);
 }
 stop.addEventListener('click',cancel);
 window.addEventListener('pagehide',()=>{leaving=true;cancel();});
 window.addEventListener('pageshow',()=>{leaving=false;});
 form.addEventListener('submit',async event=>{
   event.preventDefault();
   if(busy||!form.reportValidity())return;
   const registrar=select.value, creds={};
   for(const [name,value] of new FormData(form)){
     if(name.startsWith(registrar+'.'))creds[name.slice(registrar.length+1)]=value.trim();
   }
   lock(true);
   const started=Date.now();
   const post=async(url,args)=>{
     const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','${CONNECTION_RESULT_HEADER}':'${CONNECTION_RESULT_CONTRACT}'},body:JSON.stringify({args})});
     const reply=await response.json();
     if(!response.ok)throw Error(reply.error||'Connection could not complete. Refresh before retrying.');
     return reply.result;
   };
   const pending='Dynadot has not accepted this key yet. Check your key, secret, API access and IP restrictions.';
   const checks=[30,60,180,300,600].map(s=>started+s*1000);
   async function attempt(){
     timer=undefined;
     stop.hidden=true; button.hidden=false;
     status.textContent='Preparing your private portfolio and connecting your registrar…';
     let result;
     try{
       if(Date.now()>started+605000)throw Error(pending);
       result=await post(form.action,[registrar,creds]);
       if(registrar==='dynadot'&&result?.success===false&&result.status===401){
         const now=Date.now();
         while(checks.length&&checks[0]<=now)checks.shift();
         if(!checks.length||leaving)throw Error(pending);
         const delay=checks.shift()-now;
         status.textContent=pending+' New settings can take 10 minutes or more. Checking again in '+Math.ceil(delay/1000)+' seconds.';
         stop.hidden=false; button.hidden=true;
         timer=setTimeout(attempt,delay);
         return;
       }
       if(result?.success!==true)throw Error(result?.message||'Connection could not complete. Refresh before retrying.');
     }catch(error){
       status.textContent=error.message;
       lock(false);
       return;
     }
     // Saving succeeded. Never retry creation if the inventory read fails.
     form.reset();
     const account=result.account;
     if(account?.registrar!==registrar||!account.id){
       openPortfolio(form.dataset.base,'#/settings?tab=registrars');
       return;
     }
     status.textContent='Account saved. Checking your domains…';
     try{
       await post(form.dataset.base+'/api/syncRegistrar',[registrar,account.id]);
       const metadata=await post(form.dataset.base+'/api/getRegistrarMetadata',[]);
       const sync=metadata.find(a=>a.name===registrar&&(a.accountId??a.name)===account.id&&a.enabled)?.sync;
       if(sync?.lastSyncedAt&&sync.lastError===null&&sync.domainCount>0){
         if(form.dataset.continueSetup)location.assign('/account/setup');
         else openPortfolio(form.dataset.base);
         return;
       }
     }catch{ /* The saved account and retry action are in Settings. */ }
     openPortfolio(form.dataset.base,'#/settings?tab=registrars&account='+encodeURIComponent(account.id));
   }
   await attempt();
 });
}`;

export function validFirstConnection(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const args = Reflect.get(value, 'args');
  if (
    !Array.isArray(args) ||
    args.length < 2 ||
    args.length > 4 ||
    typeof args[0] !== 'string' ||
    !Object.hasOwn(registrars, args[0])
  )
    return false;
  if (
    (args[2] !== undefined &&
      (typeof args[2] !== 'string' || args[2].length > 120)) ||
    (args[3] !== undefined && typeof args[3] !== 'boolean')
  )
    return false;
  const provider = registrars[args[0] as RegistrarName],
    creds = args[1];
  if (
    !creds ||
    typeof creds !== 'object' ||
    Array.isArray(creds) ||
    Object.values(creds).some((v) => typeof v !== 'string' || v.length > 4096)
  )
    return false;
  return provider.configFields.every(
    (field) =>
      !field.required ||
      (typeof creds[field.name] === 'string' &&
        creds[field.name].trim().length > 0),
  );
}

/** The gateway renders this page without allocating or dispatching a tenant. */
export function portfolioStart(
  id: string,
  error = '',
  managedIp = '',
  parkio = false,
  expandRegistrar = false,
  guided = false,
) {
  const base = '/w/' + id;
  const marketForms = Object.entries(MARKET_CREDENTIAL_FIELDS)
    .map(
      ([market, fields]) =>
        `<form method="post" action="${base}/api/connectMarketAccount" data-first-market data-market="${market}" data-base="${base}"><h2>Connect ${e(market === 'afternic' ? 'Afternic' : market === 'atom' ? 'Atom' : 'Sedo')}</h2>${fields.map((field) => `<label>${e(field.label)}<input name="${e(field.name)}" type="${field.type === 'password' ? 'password' : 'text'}" autocomplete="off" maxlength="4096" ${field.required ? 'required' : ''}></label>`).join('')}<button type="submit">Connect marketplace</button><p role="status" aria-live="polite"></p></form>`,
    )
    .join('');
  const catalog = Object.entries(registrars).map(([name, Provider]) => ({
    name,
    Provider,
    help: REGISTRAR_HELP[name as RegistrarName],
  }));
  return workspacePage(
    'Start your portfolio',
    `<style>.onboarding select{font:inherit;width:100%;padding:12px;border:1px solid var(--line);border-radius:6px;background:white;color:var(--ink)}.onboarding fieldset{border:0;padding:0;margin:0;min-width:0}.onboarding fieldset[hidden]{display:none}.first-choices{display:flex;align-items:center;gap:12px 24px;flex-wrap:wrap;margin:20px 0 28px}.onboarding details{border-top:1px solid var(--line);padding:14px 0}.onboarding summary{cursor:pointer;font-weight:650}</style><section class="account onboarding"><span class="eyebrow">Your private portfolio</span><h1>Add your first domains.</h1><p>Start with a name you own or paste a list. No registrar password is needed. Your portfolio starts private.</p>
    <p class="note">After saving, review upcoming renewals and any missing dates. You can connect a registrar later for automatic updates.</p>
    <form data-add-one-domain data-base="${base}" action="${base}/api/importDomains" method="post">
    <label>Domain name<input name="domain" type="text" placeholder="your-domain.com" maxlength="253" autocapitalize="none" spellcheck="false" required></label>
    <button type="submit" disabled>Add one domain</button><p role="status" aria-live="polite"></p>
    <noscript><p>Enable JavaScript to save a domain.</p></noscript></form>
    <div class="first-choices"><a href="${base}/import">Import a domain list</a> <span>Paste names or upload a CSV</span></div>
    <details${expandRegistrar ? ' open' : ''}><summary>Connect your first registrar</summary>${error ? `<p class="error" role="alert">${e(error)}</p>` : ''}${parkio ? `<p><a class="button" href="/connectors/parkio">Connect Park.io →</a></p><p class="note">Sign in once to bring in your active Park.io domains. No API key is needed.</p>` : ''}<form action="${base}/api/connectRegistrarAccount" data-first-registrar${guided ? ' data-continue-setup="true"' : ''} data-base="${base}" method="post"><p>Choose a provider to import your domains and renewal dates.</p><label>Registrar<select required name="registrar"><option value="">Choose your registrar</option>${catalog.map(({ name, Provider }) => `<option value="${e(name)}">${e(Provider.displayName)}</option>`).join('')}</select></label>${catalog.map(({ name, Provider, help }) => `<fieldset data-registrar="${e(name)}" hidden disabled><p>${e(help.summary)}</p>${name === 'dynadot' ? `<p>For a one-time snapshot without a key, <a href="${base}/import">import a Dynadot CSV</a>.</p>` : ''}${help.hostedNotice ? `<p class="notice">${e(help.hostedNotice)}</p>` : ''}${help.links.map((link) => `<p><a target="_blank" rel="noopener noreferrer" href="${e(link.url)}">${e(link.label)} ↗</a></p>`).join('')}${name === 'namecheap' && managedIp ? `<p class="notice">Allowlist ${e(managedIp)} in your Namecheap API settings before connecting.</p>` : ''}${Provider.configFields.map((field) => `<label>${e(field.label)}<input name="${e(name + '.' + field.name)}" type="${field.type === 'password' ? 'password' : 'text'}" autocomplete="off" spellcheck="false" maxlength="4096" value="${name === 'namecheap' && field.name === 'clientIp' ? e(managedIp) : ''}" ${field.required ? 'required' : ''}></label>`).join('')}</fieldset>`).join('')}<button type="submit" disabled>Connect registrar</button><button type="button" data-stop-wait hidden>Stop waiting and edit</button><p role="status" aria-live="polite"></p><noscript><p>Enable JavaScript to connect your registrar.</p></noscript><p class="note">Your API credentials stay out of your sign-in records. They are saved in your private portfolio only after the connection succeeds.</p></form></details><details><summary>Connect a marketplace instead</summary><p>Use your existing marketplace account to bring in its listings and sales.</p>${marketForms}</details></section>`,
    id,
    'setup',
  ).replace(
    '</head>',
    `<script type="module" src="${onboardingScriptPath}"></script><script type="module" src="/auth/import-start.js"></script></head>`,
  );
}

export function validFirstMarketConnection(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const args = Reflect.get(value, 'args');
  if (
    !Array.isArray(args) ||
    args.length < 2 ||
    args.length > 3 ||
    typeof args[0] !== 'string' ||
    !Object.hasOwn(MARKET_CREDENTIAL_FIELDS, args[0])
  )
    return false;
  if (
    args[2] !== undefined &&
    (typeof args[2] !== 'string' || args[2].length > 100)
  )
    return false;
  const fields = MARKET_CREDENTIAL_FIELDS[args[0] as MarketId],
    creds = args[1];
  if (
    !creds ||
    typeof creds !== 'object' ||
    Array.isArray(creds) ||
    Object.values(creds).some((v) => typeof v !== 'string' || v.length > 4096)
  )
    return false;
  return (
    !!fields &&
    fields.every(
      (field) =>
        !field.required ||
        (typeof creds[field.name] === 'string' &&
          creds[field.name].trim().length > 0),
    )
  );
}
