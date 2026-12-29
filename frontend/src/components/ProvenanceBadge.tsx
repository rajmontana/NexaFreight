'use client';

import React from 'react';

export type ProvenanceType =
  | 'REAL'
  | 'REPLAYED'
  | 'SIMULATED'
  | 'DERIVED'
  | 'CALIBRATED'
  | 'MOCK'
  | string
  | null
  | undefined;

export interface ProvenanceConfig {
  label: 'LIVE' | 'REPLAY' | 'SIM' | string;
  provenance: string;
  bg: string;
  text: string;
  border: string;
  dotColor: string;
  cssClass: string;
  title: string;
}

export function getProvenanceConfig(provenance?: ProvenanceType): ProvenanceConfig {
  const norm = String(provenance || '').trim().toUpperCase();

  if (norm === 'CALIBRATED') {
    return {
      label: 'CALIBRATED',
      provenance: norm,
      bg: 'transparent',
      text: 'var(--ink)',
      border: '1px solid var(--border-hairline)',
      dotColor: 'var(--cobalt)',
      cssClass: 'provenance-live',
      title: 'Calibrated data source',
    };
  }

  if (norm === 'REAL' || norm === 'LIVE') {
    return {
      label: 'REAL',
      provenance: norm,
      bg: 'transparent',
      text: 'var(--ink)',
      border: '1px solid var(--border-hairline)',
      dotColor: 'var(--moss-positive)',
      cssClass: 'provenance-live',
      title: 'Real data source',
    };
  }

  if (norm === 'REPLAYED' || norm === 'DERIVED' || norm === 'REPLAY') {
    return {
      label: 'DERIVED',
      provenance: norm || 'DERIVED',
      bg: 'transparent',
      text: 'var(--ink)',
      border: '1px solid var(--border-hairline)',
      dotColor: 'var(--text-secondary)',
      cssClass: 'provenance-replay',
      title: 'Derived / Historical Replayed Telemetry',
    };
  }

  return {
    label: 'SIMULATED',
    provenance: norm || 'SIMULATED',
    bg: 'transparent',
    text: 'var(--ink)',
    border: '1px dashed var(--border-hairline)',
    dotColor: 'var(--oxide-risk)',
    cssClass: 'provenance-sim',
    title: 'Simulated Dynamic Trajectory (Synthetic Demo Feed)',
  };
}

export function getProvenanceBadgeHtml(
  provenance?: ProvenanceType,
  size: 'xs' | 'sm' | 'md' = 'xs'
): string {
  const cfg = getProvenanceConfig(provenance);

  let padding = '1px 4px';
  let fontSize = '10px';
  let dotSize = '4px';

  if (size === 'sm') {
    padding = '2px 5px';
    fontSize = '11px';
    dotSize = '5px';
  } else if (size === 'md') {
    padding = '3px 7px';
    fontSize = '12px';
    dotSize = '6px';
  }

  return `<span class="nexa-provenance-badge ${cfg.cssClass}" title="${cfg.title}" style="display:inline-flex;align-items:center;gap:3px;padding:${padding};border-radius:3px;font-size:${fontSize};font-family:'IBM Plex Mono',ui-monospace,monospace;font-weight:700;line-height:1;letter-spacing:0.06em;background:${cfg.bg};color:${cfg.text};border:${cfg.border};pointer-events:none;white-space:nowrap;user-select:none;"><span style="display:inline-block;width:${dotSize};height:${dotSize};border-radius:50%;background:${cfg.dotColor};"></span>${cfg.label}</span>`;
}

export interface ProvenanceBadgeProps {
  provenance?: ProvenanceType;
  size?: 'xs' | 'sm' | 'md';
  showDot?: boolean;
  className?: string;
  title?: string;
}

export default function ProvenanceBadge({
  provenance,
  size = 'xs',
  showDot = true,
  className = '',
  title,
}: ProvenanceBadgeProps) {
  const cfg = getProvenanceConfig(provenance);

  const sizeClasses = {
    xs: 'text-[10px] px-2 py-0.5 gap-1 tracking-[0.03em]',
    sm: 'text-[10.5px] px-2.5 py-0.5 gap-1.5 tracking-[0.03em]',
    md: 'text-[11.5px] px-2.5 py-1 gap-1.5 tracking-[0.04em]',
  }[size];

  const dotSizes = {
    xs: 'w-1.5 h-1.5',
    sm: 'w-1.5 h-1.5',
    md: 'w-1.5 h-1.5',
  }[size];

  return (
    <span
      className={`inline-flex items-center font-ui font-medium leading-none rounded-[999px] select-none border transition-colors ${sizeClasses} ${className}`}
      style={{
        backgroundColor: cfg.bg,
        color: cfg.text,
        border: cfg.border,
      }}
      title={title || cfg.title}
    >
      {showDot && (
        <span
          className={`rounded-full ${dotSizes} shrink-0`}
          style={{
            backgroundColor: cfg.dotColor,
          }}
        />
      )}
      <span>{cfg.label}</span>
    </span>
  );
}

export interface ProvenanceChipConfig {
  label: string;
  dotColor: string;
  textColor: string;
  borderStyle: string;
}

export function getProvenanceChipConfig(provenance?: ProvenanceType): ProvenanceChipConfig {
  const norm = String(provenance || '').trim().toUpperCase();

  if (norm === 'REAL') {
    return {
      label: norm,
      dotColor: 'var(--moss-positive)',
      textColor: 'var(--ink)',
      borderStyle: 'solid',
    };
  }

  if (norm === 'CALIBRATED') {
    return {
      label: norm,
      dotColor: 'var(--cobalt)',
      textColor: 'var(--ink)',
      borderStyle: 'solid',
    };
  }

  if (norm === 'DERIVED') {
    return {
      label: norm,
      dotColor: 'var(--text-secondary)',
      textColor: 'var(--ink)',
      borderStyle: 'solid',
    };
  }

  return {
    label: norm || 'SIMULATED',
    dotColor: 'var(--oxide-risk)',
    textColor: 'var(--ink)',
    borderStyle: 'dashed',
  };
}

export interface ProvenanceChipProps {
  provenance?: ProvenanceType;
  size?: 'xs' | 'sm' | 'md';
}

export function ProvenanceChip({ provenance, size = 'sm' }: ProvenanceChipProps) {
  const config = getProvenanceChipConfig(provenance);
  const sizeMap = { xs: '10px', sm: '11px', md: '12px' };

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: '2px 7px',
        fontFamily: 'var(--font-ui)',
        fontSize: sizeMap[size],
        fontWeight: 500,
        color: config.textColor,
        backgroundColor: 'var(--surface-glass)',
        border: `1px ${config.borderStyle} var(--border-hairline)`,
        borderRadius: '999px',
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        lineHeight: 1.2,
      }}
    >
      <span
        style={{
          display: 'inline-block',
          width: '5px',
          height: '5px',
          borderRadius: '50%',
          background: config.dotColor,
        }}
      />
      {config.label}
    </span>
  );
}
