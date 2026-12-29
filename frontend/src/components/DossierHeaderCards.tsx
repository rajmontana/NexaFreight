'use client';

/**
 * DossierHeaderCards — four-card strip at the top of a freight dossier:
 *   LANE  ·  SLA  ·  EXPOSURE  ·  CO₂
 *
 * Missing values print an em dash (—), never a silent zero.
 * Exposure converts backend USD at the configured fx.usd_inr rate.
 */

import React from 'react';
import { formatCo2, formatInrCompact, usdInrRate } from '@/lib/format/inr';

export interface DossierCard {
  label: string;
  value: string;
  /** Small line beneath the value. */
  note?: string;
  /** Highlight figure needing operator attention. */
  emphasis?: boolean;
  /** Tooltip disclosing derivation (e.g. FX rate). */
  title?: string;
}

export function buildDossierCards(input: {
  origin?: string | null;
  destination?: string | null;
  status?: string | null;
  slaDeadline?: string | null;
  slaStatus?: string | null;
  /** Total pending + realised exposure in USD. */
  exposureUsd?: number | null;
  /** Total CO2 for the shipment in kg. */
  co2Kg?: number | null;
  containers?: number | null;
}): DossierCard[] {
  const rate = usdInrRate();

  const lane =
    input.origin || input.destination
      ? `${input.origin ?? '—'} → ${input.destination ?? '—'}`
      : '—';

  const slaValue = input.slaStatus
    ? String(input.slaStatus).replace('_', '-')
    : input.slaDeadline
      ? new Date(input.slaDeadline).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
        })
      : '—';

  const breached = String(input.slaStatus ?? '').toUpperCase() === 'LATE';
  const atRisk = String(input.slaStatus ?? '').toUpperCase() === 'AT_RISK';

  return [
    {
      label: 'LANE',
      value: lane,
      note: input.status ? String(input.status) : undefined,
    },
    {
      label: 'SLA',
      value: slaValue,
      note: input.slaDeadline
        ? new Date(input.slaDeadline).toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          })
        : 'no deadline',
      emphasis: breached || atRisk,
    },
    {
      label: 'EXPOSURE',
      value:
        input.exposureUsd === null || input.exposureUsd === undefined
          ? '—'
          : formatInrCompact(input.exposureUsd * rate),
      note: 'penalties + demurrage',
      emphasis: (input.exposureUsd ?? 0) > 0,
      title: `Converted from USD at fx.usd_inr = ${rate}`,
    },
    {
      label: 'CO₂',
      value:
        input.co2Kg === null || input.co2Kg === undefined
          ? '—'
          : formatCo2(input.co2Kg),
      note: input.containers ? `${input.containers} container(s)` : 'GLEC basis',
    },
  ];
}

function Card({ card, spacious }: { card: DossierCard; spacious: boolean }) {
  const dead = card.value === '—';
  const prettyLabel =
    card.label === 'CO₂'
      ? 'CO₂ emissions'
      : card.label === 'SLA'
        ? 'SLA status'
        : card.label.charAt(0) + card.label.slice(1).toLowerCase();
  return (
    <div
      data-dossier-card={card.label}
      title={card.title}
      className={`min-w-0 rounded-[8px] border flex flex-col gap-1 transition-colors ${
        spacious ? 'px-4 py-3' : 'px-3 py-2'
      }`}
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: card.emphasis && !dead ? 'var(--accent-primary)' : 'var(--border)',
        boxShadow: spacious ? 'var(--shadow-editorial)' : undefined,
      }}
    >
      <span
        className="font-ui text-[11px] font-medium"
        style={{ color: 'var(--ink-muted)' }}
      >
        {prettyLabel}
      </span>
      <span
        className={`font-display font-semibold leading-tight tabular-nums tracking-tight truncate ${
          spacious ? 'text-[20px]' : 'text-[15.5px]'
        }`}
        style={{
          color: dead
            ? 'var(--ink-muted)'
            : card.emphasis
              ? 'var(--status-crimson)'
              : 'var(--ink-loud)',
        }}
      >
        {card.value}
      </span>
      {card.note && (
        <span
          className="font-ui text-[11px] truncate"
          style={{ color: 'var(--ink-muted)' }}
        >
          {card.note}
        </span>
      )}
    </div>
  );
}

export default function DossierHeaderCards({
  cards,
  columns = 2,
}: {
  cards: DossierCard[];
  columns?: 2 | 4;
}) {
  return (
    <div
      data-testid="dossier-header-cards"
      className={
        columns === 4
          ? 'grid grid-cols-2 lg:grid-cols-4 gap-3'
          : 'grid grid-cols-2 gap-2'
      }
    >
      {cards.map((c) => (
        <Card key={c.label} card={c} spacious={columns === 4} />
      ))}
    </div>
  );
}
