import { expect, it } from 'vitest';
import { transactionPolicy } from './transaction-policy';

it('rejects mutable prices and ambiguous transfer instructions before requesting approval', () => {
  expect(
    transactionPolicy('pushMarketPrices', ['account', ['fixture.example']]),
  ).toBe('deny');
  expect(
    transactionPolicy('startMarketBulk', [[], { kind: 'pushAskingPrices' }]),
  ).toBe('deny');
  expect(
    transactionPolicy('setMarketSaleAuthCode', ['account', 'sale', '   ']),
  ).toBe('deny');
  expect(transactionPolicy('setMarketSaleAuthCode', ['account', 'sale'])).toBe(
    'approve',
  );
  expect(
    transactionPolicy('writeMarketListings', [
      'account',
      [{ name: 'fixture.example', price: 123 }],
    ]),
  ).toBe('approve');
});
