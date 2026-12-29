'use client';

import React from 'react';

export type CopilotSource = 'llm' | 'rules' | 'rules_fallback' | string;

export interface CopilotVerdict {
  answer: string;
  source: CopilotSource;
  provenance?: string;
}

export function splitVerdict(answer: string): { verdict: string; basis: string } {
  const text = String(answer ?? '').trim();
  if (!text) return { verdict: '', basis: '' };

  const nl = text.indexOf('\n');
  if (nl > 0 && nl < 220) {
    return { verdict: text.slice(0, nl).trim(), basis: text.slice(nl + 1).trim() };
  }

  const m = text.match(/^([\s\S]{10,220}?[.!?])(\s+)([\s\S]*)$/);
  if (m) return { verdict: m[1].trim(), basis: m[3].trim() };

  return { verdict: text, basis: '' };
}

export function sourceLabel(source: CopilotSource): {
  text: string;
  trusted: boolean;
} {
  switch (source) {
    case 'llm':
      return { text: 'MODEL REASONED', trusted: true };
    case 'rules':
      return { text: 'DETERMINISTIC RULES', trusted: true };
    case 'rules_fallback':
      return { text: 'FALLBACK — MODEL UNREACHABLE', trusted: false };
    default:
      return { text: String(source ?? 'UNKNOWN').toUpperCase(), trusted: false };
  }
}

function Register({ tag, body }: { tag: string; body: string }) {
  if (!body) return null;
  return (
    <div className="flex gap-2.5 items-start">
      <span
        className="font-ui text-[10px] font-semibold uppercase tracking-[0.06em] min-w-[48px] pt-0.5 shrink-0"
        style={{ color: 'var(--ink-muted)' }}
      >
        {tag}
      </span>
      <span
        className="font-ui text-[12px] leading-relaxed whitespace-pre-wrap"
        style={{ color: 'var(--ink-loud)' }}
      >
        {body}
      </span>
    </div>
  );
}

export default function CopilotVerdictCard({
  verdict,
  action,
}: {
  verdict: CopilotVerdict;
  action?: string;
}) {
  const { verdict: head, basis } = splitVerdict(verdict.answer);
  const src = sourceLabel(verdict.source);

  return (
    <div
      data-testid="copilot-verdict"
      data-source={verdict.source}
      className="rounded-[8px] border p-3 flex flex-col gap-2"
      style={{
        borderColor: 'var(--border)',
        borderLeftWidth: 2,
        borderLeftColor: src.trusted ? 'var(--accent-primary)' : 'var(--status-crimson)',
        backgroundColor: 'var(--surface-solid)',
      }}
    >
      <Register tag="Verdict" body={head} />
      <Register tag="Basis" body={basis} />
      <Register tag="Action" body={action ?? ''} />

      <div
        className="flex items-center gap-2 pt-2 border-t font-ui text-[10.5px]"
        style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
      >
        <span
          className="px-2 py-0.5 rounded-full border font-medium"
          style={{
            borderColor: src.trusted ? 'var(--border)' : 'var(--status-crimson)',
            color: src.trusted ? 'var(--accent-primary)' : 'var(--status-crimson)',
            backgroundColor: 'var(--bg-subtle)',
          }}
        >
          {src.text}
        </span>
        {verdict.provenance && (
          <span>Source: {String(verdict.provenance).toLowerCase()}</span>
        )}
      </div>
    </div>
  );
}
