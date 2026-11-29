import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SalesEntryClient } from '@/app/dashboard/inventory/sales-entry/sales-entry-client';

it('SSR: CSV selection waits for its client handlers instead of accepting a lost first file', () => {
  const html = renderToStaticMarkup(createElement(SalesEntryClient, { branches: [], scopedBranchId: null }));
  expect(html).toMatch(/<fieldset[^>]*disabled=""/);
  expect(html).toMatch(/<fieldset[^>]*aria-busy="true"/);
  expect(html).toContain('Preparando carga de ventas');
  expect(html).toContain('role="status"');
});
