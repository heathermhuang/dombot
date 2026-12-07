import { landingAStyles } from './landing-a-styles';

export const listingCheck = 'https://scan.domains.domains/listing-check';
export const bangkokReport = listingCheck + '?domain=bangkok.vc';
const external = '<span aria-hidden="true">↗</span>';
export const landingStyles = landingAStyles;

export const landingHeader = (
  summit: boolean,
  registrationOpen: boolean,
) => `<header class="container site-nav">
  <a class="brand" href="/" aria-label="domains.domains">domains<span>.</span>domains</a>
  <nav class="nav-center" aria-label="Product">
    <a href="${summit ? '/' : ''}#readiness">Connect your AI</a>
    <a href="${summit ? '/' : ''}#features">Workflow</a>
    <a href="/security">Security</a>
  </nav>
  <div class="nav-actions"><a href="/login">Sign in</a>${summit ? '' : `<a href="/signup" class="btn">${registrationOpen ? 'Get started' : 'Request access'} ${external}</a>`}</div>
</header>`;

export const portfolioClip =
  '<img class="portfolio-clip" src="/summit/portfolio-clip.svg" alt="An orange MCP clip brings domains, renewals and listings together." width="1448" height="1086">';
