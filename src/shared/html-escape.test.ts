import { expect, it } from 'vitest';
import { escapeHtml } from './html-escape';

it('encodes punctuation and existing entities without changing Unicode', () => {
  expect(escapeHtml(`A & B < sample > "quote" 'apostrophe' 界 &amp;`)).toBe(
    'A &amp; B &lt; sample &gt; &quot;quote&quot; &#39;apostrophe&#39; 界 &amp;amp;',
  );
});
