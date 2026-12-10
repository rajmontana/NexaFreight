import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CopilotMarkdown, { parseMarkdownBlocks, tokenizeInline } from './CopilotMarkdown';

describe('CopilotMarkdown parser & XSS-safe renderer', () => {
  it('parses headings, paragraphs, bold, bullet lists, and inline code', () => {
    const md = [
      '### Operational Copilot Assessment: Shipment glob-sea-001',
      '',
      '**Route Overview:** Active corridor via `INNSA` to `NLRTM`.',
      '',
      '- **Delivery Schedule & SLA:** Due in 3d',
      '* **Demurrage Risk:** ₹13,412 exposure',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toEqual([
      { type: 'heading', level: 3, text: 'Operational Copilot Assessment: Shipment glob-sea-001' },
      { type: 'paragraph', text: '**Route Overview:** Active corridor via `INNSA` to `NLRTM`.' },
      {
        type: 'ul',
        items: [
          '**Delivery Schedule & SLA:** Due in 3d',
          '**Demurrage Risk:** ₹13,412 exposure',
        ],
      },
    ]);
  });

  it('tokenizes inline bold and code without mutating inner code text', () => {
    const tokens = tokenizeInline('Run `**not_bold**` and **stay bold** now.');
    expect(tokens).toEqual([
      { type: 'text', value: 'Run ' },
      { type: 'code', value: '**not_bold**' },
      { type: 'text', value: ' and ' },
      { type: 'bold', value: 'stay bold' },
      { type: 'text', value: ' now.' },
    ]);
  });

  it('renders clean semantic HTML without raw ###, **, or * markers', () => {
    const md = [
      '## Summary',
      '### Key Risks',
      'Total exposure is **₹3.25 Cr** across `RED_SEA`.',
      '* Reroute via **Cape of Good Hope**',
      '- Monitor `INNSA` berth congestion',
    ].join('\n');

    const html = renderToStaticMarkup(React.createElement(CopilotMarkdown, { content: md }));
    expect(html).toContain('<h3');
    expect(html).toContain('<h4');
    expect(html).toContain('<strong');
    expect(html).toContain('<code');
    expect(html).toContain('<ul');
    expect(html).toContain('<li');
    expect(html).toContain('tabular-nums');
    expect(html).not.toContain('###');
    expect(html).not.toContain('**');
    expect(html).not.toContain('* Reroute');
  });

  it('escapes raw HTML / script payloads safely without dangerouslySetInnerHTML', () => {
    const evil = '### Alert <script>alert(1)</script>\n- <img src=x onerror=alert(2)>';
    const html = renderToStaticMarkup(React.createElement(CopilotMarkdown, { content: evil }));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
  });
});
