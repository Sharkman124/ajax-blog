/* Safe, zero-dependency Markdown renderer for Ajax */
(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(rawUrl, allowDataImage = false) {
    const url = String(rawUrl || '').trim();
    if (!url) return '';
    if (url.startsWith('#') || (url.startsWith('/') && !url.startsWith('//'))) {
      return escapeHtml(url);
    }
    if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) {
      return escapeHtml(url);
    }
    if (allowDataImage && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url)) {
      return escapeHtml(url);
    }
    return '';
  }

  function renderInline(text) {
    const codeTokens = [];
    let out = String(text || '').replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${escapeHtml(code)}</code>`);
      return `@@CODE_${idx}@@`;
    });

    out = escapeHtml(out);

    // Images ![alt](url)
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
      const safe = sanitizeUrl(src, true);
      if (!safe) return escapeHtml(alt);
      return `<img src="${safe}" alt="${alt}" loading="lazy" />`;
    });

    // Links [text](url)
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const safe = sanitizeUrl(href, false);
      if (!safe) return label;
      const external = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${safe}"${external}>${label}</a>`;
    });

    // Bold & italic
    out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^\*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    out = out.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    out = out.replace(/@@CODE_(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || '');
    return out;
  }

  function renderMarkdown(source) {
    const normalized = String(source || '').replace(/\r\n?/g, '\n');
    const codeBlocks = [];

    // Extract fenced code blocks first so their contents are untouched
    const withPlaceholders = normalized.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const label = escapeHtml((lang || 'code').trim());
      const body = escapeHtml(code.replace(/\n$/, ''));
      codeBlocks.push(
        `<div class="code-block-wrap">` +
          `<div class="code-block-header"><span>${label}</span>` +
          `<button type="button" class="copy-code-btn" data-copy-code="${idx}">Copy</button></div>` +
          `<pre><code>${body}</code></pre>` +
        `</div>`
      );
      return `\n\n@@BLOCK_${idx}@@\n\n`;
    });

    const lines = withPlaceholders.split('\n');
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i += 1;
        continue;
      }

      const blockMatch = line.trim().match(/^@@BLOCK_(\d+)@@$/);
      if (blockMatch) {
        html.push(codeBlocks[Number(blockMatch[1])] || '');
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
        html.push('<hr />');
        i += 1;
        continue;
      }

      // Headings
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        html.push(`<h${level}>${renderInline(headingMatch[2].trim())}</h${level}>`);
        i += 1;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ''));
          i += 1;
        }
        const inner = quoteLines
          .join('\n')
          .split(/\n{2,}/)
          .map((para) => `<p>${renderInline(para.replace(/\n/g, ' '))}</p>`)
          .join('');
        html.push(`<blockquote>${inner}</blockquote>`);
        continue;
      }

      // Table (simple GFM pipe table)
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])
      ) {
        const parseRow = (row) =>
          row
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim());

        const headers = parseRow(line);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          bodyRows.push(parseRow(lines[i]));
          i += 1;
        }
        html.push(
          `<table><thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>` +
            `<tbody>${bodyRows
              .map((r) => `<tr>${headers.map((_, idx) => `<td>${renderInline(r[idx] || '')}</td>`).join('')}</tr>`)
              .join('')}</tbody></table>`
        );
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*+]\s+/, ''))}</li>`);
          i += 1;
        }
        html.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
          i += 1;
        }
        html.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^@@BLOCK_\d+@@$/.test(lines[i].trim()) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !/^(\s*[-*_]\s*){3,}$/.test(lines[i])
      ) {
        paraLines.push(lines[i].trim());
        i += 1;
      }
      html.push(`<p>${renderInline(paraLines.join(' '))}</p>`);
    }

    return html.join('\n');
  }

  global.AjaxMarkdown = {
    render: renderMarkdown,
    escapeHtml
  };
})(window);
