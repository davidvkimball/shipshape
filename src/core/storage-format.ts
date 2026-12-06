// Converts the small Markdown subset Shipshape and the agent produce
// (headings, bullet lists, paragraphs, **bold**, `code`) into Confluence
// storage format. Everything is escaped first, so no raw HTML gets through.

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inline(text: string): string {
  // Split out code spans first so bold never straddles a <code> tag.
  return text
    .split(/(`[^`]+`)/)
    .map((part) =>
      /^`[^`]+`$/.test(part)
        ? `<code>${escapeXml(part.slice(1, -1))}</code>`
        : escapeXml(part).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>'),
    )
    .join('');
}

export function markdownToStorage(markdown: string): string {
  const out: string[] = [];
  let list: string[] | null = null;
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join(' ')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join('')}</ul>`);
    list = null;
  };

  for (const raw of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      const level = Math.min(heading[1].length, 6);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet) {
      flushPara();
      (list ??= []).push(bullet[1]);
    } else if (line.trim() === '') {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return out.join('');
}

/** The first "# Heading" in the markdown, used as the page title. */
export function titleFrom(markdown: string, fallback: string): string {
  const m = /^#[ \t]+(.+)$/m.exec(markdown);
  return (m ? m[1] : fallback).trim().slice(0, 255);
}

/** Drop the first H1 since Confluence shows the title separately. */
export function withoutTitle(markdown: string): string {
  return markdown.replace(/^#[ \t]+.+\n?/m, '');
}
