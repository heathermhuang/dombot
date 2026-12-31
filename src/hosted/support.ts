import { mobileDownloads } from './mobile-downloads';
import { page } from './views';

export function supportPage(apple = false): string {
  return page(
    'Domains support',
    `<article class="legal support">
      <h1>Domains support</h1>
      <p class="lead">Need help with the app or your portfolio? Email <a href="mailto:domains@domains.domains">domains@domains.domains</a>.</p>
      <p>Tell us what you tried, what happened and which device or browser you used. For the app, include the build number if you know it. Hide personal details in screenshots. Never send passwords, sign-in codes or registrar API keys.</p>
      <p><strong>Domains – Portfolio Manager</strong> is the mobile app for domains.domains. <a href="/#mobile">See app screenshots</a>.</p>
      ${mobileDownloads(apple)}
      <h2>Common questions</h2>
      <details id="connect-phone" open>
        <summary>How do I connect my phone?</summary>
        <p>In Domains, choose <strong>Sign in to Domains</strong>. Use the email address for your portfolio and approve the phone connection. Your browser should return to the app automatically. If it asks to open Domains, allow it. If the connection does not finish, reopen Domains and start sign-in again.</p>
        <p>If you cannot sign in, <a href="/login">try signing in on the web</a> or email us from the address you used for your account.</p>
      </details>
      <details>
        <summary>Why am I missing notifications?</summary>
        <p>Allow notifications for Domains in your phone settings. In the app, open <strong>Settings</strong>, choose renewal reminders or verified buyer activity and tap <strong>Save alerts</strong>. Check quiet hours and use <strong>Send test notification</strong> if available.</p>
        <p>An update may keep an earlier permission choice. If the app asks you to sign in again, reconnect the phone to resume alerts. <a href="/privacy#mobile-alerts">How mobile alerts use your data</a>.</p>
      </details>
      <details>
        <summary>How do I add a domain or check a renewal?</summary>
        <p>Tap <strong>+</strong> on Home or Domains. Connect a registrar, import a list or enter a domain name. Public records may omit details such as the renewal price and auto-renew setting.</p>
        <p>Open <strong>Renewals</strong> and select a domain to see its dates and latest estimate. Confirm the price and renew at your registrar. Changing a reminder in Domains does not renew or cancel a registration.</p>
      </details>
      <details>
        <summary>Where can I find domain inquiries?</summary>
        <p>Open <strong>Inbox</strong> to read and reply to verified inquiries. If you want to contact the owner of a listed domain, use <strong>Get in touch</strong> on the domain’s listing.</p>
      </details>
      <details>
        <summary>How do I connect Ask?</summary>
        <p>Sign in and enable MCP in <a href="/account/mcp">MCP settings</a>. In the app, open <strong>Ask</strong> and choose <strong>Connect Ask</strong> to approve read-only access. Keep passwords and API keys out of chat.</p>
      </details>
      <section id="delete-account">
        <h2>Delete your Domains account</h2>
        <p>In the app, open <strong>Settings</strong> and choose <strong>Close and delete account</strong>. On the web, <a href="/account/close">request account deletion</a>. Sign in, confirm your identity and follow the instructions. Export a backup first if you want to keep your portfolio records.</p>
        <p>Closing your account disables access immediately. We retain portfolio data for 30 days for recovery before erasure. Your registrar accounts and domain registrations stay unchanged. See our <a href="/privacy">privacy policy</a> for retention details.</p>
        <p>If you cannot sign in, email <a href="mailto:domains@domains.domains?subject=Account%20deletion">domains@domains.domains</a> for help with account deletion.</p>
      </section>
      <p class="note">Domains is operated by Magic Crystal Limited, Hong Kong.</p>
    </article>`,
    undefined,
    { href: '/login', label: 'Sign in' },
  );
}
