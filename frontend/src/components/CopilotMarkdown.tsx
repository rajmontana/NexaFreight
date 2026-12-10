'use client';

import React from 'react';

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'paragraph'; text: string };

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'bold'; value: string };

/**
 * Tokenize inline Markdown (`code` and **bold**) into safe data tokens.
 * Pure string slicing without HTML interpolation prevents XSS by design.
 */
export function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let i = 0;

  const pushText = (chunk: string) => {
    if (!chunk) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === 'text') {
      prev.value += chunk;
    } else {
      tokens.push({ type: 'text', value: chunk });
    }
  };

  while (i < text.length) {
    // 1. Inline code span: `...`
    if (text[i] === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        tokens.push({ type: 'code', value: text.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // 2. Bold span: **...**
    if (text[i] === '*' && text[i + 1] === '*') {
      const close = text.indexOf('**', i + 2);
      if (close > i + 2) {
        tokens.push({ type: 'bold', value: text.slice(i + 2, close) });
        i = close + 2;
        continue;
      }
    }

    pushText(text[i]);
    i += 1;
  }

  return tokens;
}

/**
 * Parse block-level Markdown (headings, bullet lists, numbered lists, paragraphs).
 */
export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Heading: #, ##, ###, ####
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i += 1;
      continue;
    }

    // Unordered list: * item or - item
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        const m = cur.match(/^[-*]\s+(.+)$/);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list: 1. item
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        const m = cur.match(/^\d+\.\s+(.+)$/);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph: collect contiguous lines until blank line, heading, or list item
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (!cur || /^(#{1,4})\s+/.test(cur) || /^[-*]\s+/.test(cur) || /^\d+\.\s+/.test(cur)) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    }
  }

  return blocks;
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  return tokenizeInline(text).map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (tok.type === 'code') {
      return (
        <code
          key={key}
          className="font-mono text-[11px] tabular-nums px-1 py-0.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--paper)] text-[var(--ink)]"
        >
          {tok.value}
        </code>
      );
    }
    if (tok.type === 'bold') {
      return (
        <strong key={key} className="font-semibold text-[var(--ink)] tabular-nums">
          {tok.value}
        </strong>
      );
    }
    return <React.Fragment key={key}>{tok.value}</React.Fragment>;
  });
}

export default function CopilotMarkdown({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) return null;

  return (
    <div className="font-ui text-[12.5px] leading-relaxed text-[var(--ink)] tabular-nums space-y-2">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-[14px]'
              : block.level === 2
                ? 'text-[13.5px]'
                : 'text-[12.5px]';
          const HeadingTag = (`h${Math.min(block.level + 1, 6)}` as 'h2' | 'h3' | 'h4' | 'h5');
          return (
            <HeadingTag
              key={idx}
              className={`font-ui ${sizeClass} font-semibold tracking-tight text-[var(--ink)] pt-1 first:pt-0 border-b border-[var(--border-hairline)] pb-1 tabular-nums`}
            >
              {renderInline(block.text, `h-${idx}`)}
            </HeadingTag>
          );
        }

        if (block.type === 'ul') {
          return (
            <ul key={idx} className="list-disc pl-4 space-y-1 my-1 text-[var(--ink)]">
              {block.items.map((item, j) => (
                <li key={j} className="leading-relaxed tabular-nums">
                  {renderInline(item, `ul-${idx}-${j}`)}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'ol') {
          return (
            <ol key={idx} className="list-decimal pl-4 space-y-1 my-1 text-[var(--ink)]">
              {block.items.map((item, j) => (
                <li key={j} className="leading-relaxed tabular-nums">
                  {renderInline(item, `ol-${idx}-${j}`)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className="leading-relaxed tabular-nums text-[var(--ink)]">
            {renderInline(block.text, `p-${idx}`)}
          </p>
        );
      })}
    </div>
  );
}
