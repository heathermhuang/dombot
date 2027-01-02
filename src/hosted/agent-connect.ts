import { encodeBase64 } from '../shared/base64.mjs';
import { escapeHtml as e } from '../shared/html-escape';
import { page } from './views';

export const agentConnectPath = '/connect-agent';
export const agentOpenApiPath = '/api/agent/openapi.json';
export const agentCopyScriptPath = '/connect-agent/copy-v1.js';

export const agentCopyScript = `document.querySelectorAll('[data-copy]').forEach((button) => {
  const field = document.getElementById(button.getAttribute('data-copy'));
  if (!(field instanceof HTMLInputElement)) return;
  button.hidden = false;
  button.addEventListener('click', async () => {
    const status = button.parentElement.nextElementSibling;
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = 'Copied.';
    } catch {
      field.focus();
      field.select();
      status.textContent = 'Selected. Use your device’s copy command.';
    }
  });
});`;

export function agentConnectPage(origin: string) {
  const mcp = new URL('/mcp/catalog', origin).href;
  const cursor = new URL('cursor://anysphere.cursor-deeplink/mcp/install');
  cursor.searchParams.set('name', 'domains-domains-catalog');
  cursor.searchParams.set(
    'config',
    encodeBase64(new TextEncoder().encode(JSON.stringify({ url: mcp }))),
  );
  const copy = (id: string, label: string, value: string) =>
    `<div class="agent-copy"><input id="${id}" aria-label="${label}" readonly spellcheck="false" value="${e(value)}"><button type="button" data-copy="${id}" aria-label="Copy ${label}" hidden>Copy</button></div><span class="agent-copy-status" role="status"></span>`;

  return page(
    'Search published domain listings with your AI',
    `<style>
.agent-connect{max-width:760px;margin:32px auto 56px}.agent-connect h1{font-size:clamp(28px,4vw,40px)}.agent-connect details{padding:8px 0;border-top:1px solid var(--line)}.agent-connect summary{font-weight:650}.agent-connect details>p{margin:8px 0}.agent-connect section{padding:20px 0;border-top:1px solid var(--line)}.agent-connect h2,.agent-connect section p{margin:0 0 10px}.agent-connect .agent-url{background:white;border:1px solid var(--line);border-radius:10px;padding:18px;margin:24px 0}.agent-url label{margin:0}.agent-copy{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:stretch;margin-top:8px}.agent-copy button[hidden]{display:none}.agent-copy input{min-width:0;margin:0;font:14px ui-monospace,monospace}.agent-copy-status:not(:empty){display:block;margin-top:6px;font-size:14px}.agent-connect a:not(.button){text-decoration:underline}.agent-connect .docs{font-size:14px}.agent-connect .button{margin-top:5px}.agent-connect .cli{display:grid;gap:12px}.agent-connect .cli label{margin:0}
</style>
<div class="agent-connect">
<h1>Search published domain listings with your AI</h1>
<p>Connect to the public catalog without an account. Check the current asking price or see how the seller takes inquiries.</p>
<p><a href="/catalog">Browse domains</a> · <a href="/help/find-a-domain">Look up a domain in your browser</a> · <a href="/account/mcp">Connect your private portfolio</a></p>
<div class="agent-url"><label for="catalog-url">Public MCP URL</label>${copy('catalog-url', 'public MCP URL', mcp)}</div>
<p>Try asking “Find a short name for a design studio. Does this domain have a current asking price? Show me how to contact the seller if I need a quote.”</p>
<h2>Choose your assistant</h2><details><summary id="claude">Claude</summary><p>In Customize → Connectors, choose Add custom connector. Name it Domains.Domains and paste the MCP URL. No sign in to Domains.Domains is required. Team and Enterprise members can ask an owner to add the connector.</p><a class="docs" href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp">Claude connector instructions</a></details>
<details><summary id="chatgpt">ChatGPT</summary><p>On ChatGPT web, use a workspace that allows custom MCP servers. Go to Plugins → + → Add custom MCP server. Enter Domains.Domains and the MCP URL, choose <strong>No authentication</strong>, and create and install the plugin. In a new Work chat, select the plugin with @.</p><a class="docs" href="https://developers.openai.com/plugins/quickstart">ChatGPT plugin instructions</a></details>
<details><summary id="cursor">Cursor</summary><a class="button" href="${e(cursor.href)}">Install in Cursor</a></details>
<details><summary id="terminal">Command line</summary><div class="cli">
<div><label for="codex-command">Codex</label>${copy('codex-command', 'Codex command', `codex mcp add domains-domains-catalog --url ${mcp}`)}</div>
<div><label for="claude-command">Claude Code</label>${copy('claude-command', 'Claude Code command', `claude mcp add --transport http domains-domains-catalog ${mcp}`)}</div>
<div><label for="gemini-command">Gemini CLI</label>${copy('gemini-command', 'Gemini CLI command', `gemini mcp add --transport http domains-domains-catalog ${mcp}`)}</div>
</div></details>
<section aria-labelledby="try-catalog"><h2 id="try-catalog">When a seller invites inquiries</h2><p>Choose a published name in the <a href="/catalog">public catalog</a> to confirm how to contact the seller.</p><p>Developers can use the <a href="${agentOpenApiPath}">OpenAPI contract</a>.</p></section>
</div><script src="${agentCopyScriptPath}" defer></script>`,
    undefined,
    { href: '/help', label: 'Buyer help' },
  );
}
