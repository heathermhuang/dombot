import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MarketActionDialog } from './MarketActionDialog';
vi.mock('../../lib/platform', () => ({ webAuthMode: () => 'gateway' }));
vi.mock('../../store/app', () => ({
  useAppStore: () => {
    throw Error('Automatic publishing must stop before opening DNS controls');
  },
}));
vi.mock('@/components/ui/dialog', () => {
  const passthrough = ({ children }: { children: unknown }) => children;
  return Object.fromEntries(
    [
      'Dialog',
      'DialogContent',
      'DialogDescription',
      'DialogFooter',
      'DialogHeader',
      'DialogTitle',
    ].map((k) => [k, passthrough]),
  );
});
it('blocks automatic price publication before mounting any DNS controls on hosted portfolios', () => {
  expect(
    renderToStaticMarkup(
      createElement(MarketActionDialog, {
        action: 'list',
        domains: [],
        onClose: () => {},
      }),
    ),
  ).toContain('Automatic price publication is unavailable');
});
