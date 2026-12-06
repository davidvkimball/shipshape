import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeXml, markdownToStorage, titleFrom, withoutTitle } from '../src/core/storage-format.ts';

test('converts headings, lists and paragraphs', () => {
  const md = "# What's new in 2.4\n\nPlanned for 2026-12-20\n\n## New\n\n- Gift cards (SHIP-6)\n- **Faster** `checkout`\n\nThanks!";
  assert.equal(
    markdownToStorage(md),
    "<h1>What&#39;s new in 2.4</h1><p>Planned for 2026-12-20</p><h2>New</h2><ul><li>Gift cards (SHIP-6)</li><li><strong>Faster</strong> <code>checkout</code></li></ul><p>Thanks!</p>",
  );
});

test('escapes raw HTML and macros', () => {
  const out = markdownToStorage('- <script>alert(1)</script>\n<ac:structured-macro ac:name="html"/>');
  assert.doesNotMatch(out, /<script|<ac:/);
  assert.match(out, /&lt;script&gt;/);
  assert.equal(escapeXml(`a&b"'`), 'a&amp;b&quot;&#39;');
});

test('title helpers', () => {
  assert.equal(titleFrom('# Notes for 2.4\n\n- x', 'fallback'), 'Notes for 2.4');
  assert.equal(titleFrom('- x', 'fallback'), 'fallback');
  assert.equal(withoutTitle('# T\n\n## New\n- x\n'), '\n## New\n- x\n');
});

test('bold and code never interleave, title regex stays on one line', () => {
  assert.equal(markdownToStorage('- **a `b** c`'), '<ul><li>**a <code>b** c</code></li></ul>');
  assert.equal(markdownToStorage('**bold** and `**not bold**`'), '<p><strong>bold</strong> and <code>**not bold**</code></p>');
  assert.equal(titleFrom('#\n\nBody text', 'fallback'), 'fallback');
  assert.equal(withoutTitle('#\n\nBody text'), '#\n\nBody text');
});
