'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'framer-motion';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

/**
 * animate-ui + Framer Motion shared physics primitives (SPEC §7).
 */
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 400,
  damping: 30,
};

export const DRAWER_EASE: Transition = {
  duration: 0.2,
  ease: [0.16, 1, 0.3, 1],
};

export interface SlidingTabOption<T extends string> {
  value: T;
  label: React.ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  title?: string;
}

export interface SlidingTabPillProps<T extends string> {
  options: SlidingTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
  className?: string;
  size?: 'sm' | 'md';
}

export function SlidingTabPill<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  className = '',
  size = 'sm',
}: SlidingTabPillProps<T>) {
  const reduced = useReducedMotionPref();
  const padClass = size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-[12px]';

  return (
    <div
      role="tablist"
      className={`inline-flex items-center p-0.5 rounded-[7px] border select-none ${className}`}
      style={{
        backgroundColor: 'var(--bg-subtle)',
        borderColor: 'var(--border)',
      }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <motion.button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={opt.ariaLabel}
            aria-disabled={opt.disabled || undefined}
            disabled={opt.disabled}
            title={opt.title}
            whileTap={reduced || opt.disabled ? undefined : { scale: 0.96 }}
            onClick={() => {
              if (!opt.disabled) onChange(opt.value);
            }}
            className={`relative ${padClass} font-ui font-medium rounded-[5px] transition-colors whitespace-nowrap ${
              opt.disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
            }`}
            style={{
              color: active ? 'var(--ink-loud)' : 'var(--ink-muted)',
            }}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={reduced ? { duration: 0 } : SPRING_SNAPPY}
                className="absolute inset-0 rounded-[5px] border"
                style={{
                  backgroundColor: 'var(--surface-solid)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: '0 1px 2px rgba(28, 27, 24, 0.06)',
                  zIndex: 0,
                }}
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1">{opt.label}</span>
          </motion.button>
        );
      })}
    </div>
  );
}

export interface SlidingNumberProps {
  value: number;
  format?: (n: number) => string;
  durationMs?: number;
  className?: string;
}

export function SlidingNumber({
  value,
  format = (n) => String(Math.round(n)),
  durationMs = 380,
  className = '',
}: SlidingNumberProps) {
  const reduced = useReducedMotionPref();
  const [display, setDisplay] = useState<number>(value);
  const prevRef = useRef<number>(value);

  useEffect(() => {
    if (!Number.isFinite(value)) return;
    if (reduced || durationMs <= 0) {
      prevRef.current = value;
      return;
    }

    const from = Number.isFinite(prevRef.current) ? prevRef.current : value;
    const to = value;
    if (from === to) {
      return;
    }

    let raf = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + (to - from) * eased);
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = to;
        setDisplay(to);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs, reduced]);

  const effectiveDisplay = !Number.isFinite(value)
    ? display
    : reduced || durationMs <= 0
    ? value
    : display;

  return (
    <span className={`tabular-nums ${className}`}>
      {format(effectiveDisplay)}
    </span>
  );
}

export interface AnimatedSheetProps {
  open: boolean;
  onClose: () => void;
  side?: 'right' | 'left';
  widthClassName?: string;
  ariaLabel?: string;
  zIndexClassName?: string;
  children: React.ReactNode;
}

export function AnimatedSheet({
  open,
  onClose,
  side = 'right',
  widthClassName = 'w-[360px] max-w-[95vw]',
  ariaLabel,
  zIndexClassName = 'z-[1070]',
  children,
}: AnimatedSheetProps) {
  const reduced = useReducedMotionPref();
  const xOffset = side === 'right' ? 32 : -32;
  const posClass = side === 'right' ? 'right-0 border-l' : 'left-0 border-r';

  return (
    <AnimatePresence>
      {open && (
        <div className={`fixed inset-0 ${zIndexClassName} flex`}>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0"
            style={{ backgroundColor: 'var(--surface-scrim)' }}
            aria-hidden="true"
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            initial={reduced ? { opacity: 1 } : { opacity: 0, x: xOffset }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, x: xOffset }}
            transition={reduced ? { duration: 0 } : DRAWER_EASE}
            className={`fixed top-0 bottom-0 ${posClass} ${widthClassName} flex flex-col overflow-hidden`}
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              boxShadow: 'var(--shadow-editorial)',
            }}
          >
            {children}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

export interface AnimatedDialogProps {
  open: boolean;
  onClose: () => void;
  maxWidthClassName?: string;
  ariaLabel?: string;
  zIndexClassName?: string;
  children: React.ReactNode;
}

export function AnimatedDialog({
  open,
  onClose,
  maxWidthClassName = 'max-w-xl',
  ariaLabel,
  zIndexClassName = 'z-[1090]',
  children,
}: AnimatedDialogProps) {
  const reduced = useReducedMotionPref();

  return (
    <AnimatePresence>
      {open && (
        <div
          className={`fixed inset-0 ${zIndexClassName} flex items-center justify-center p-4`}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0"
            style={{ backgroundColor: 'var(--surface-scrim)' }}
            aria-hidden="true"
          />
          <motion.div
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
            transition={reduced ? { duration: 0 } : DRAWER_EASE}
            onClick={(e) => e.stopPropagation()}
            className={`relative w-full ${maxWidthClassName} rounded-[4px] border overflow-hidden`}
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              boxShadow: 'var(--shadow-editorial)',
            }}
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export interface DraftingButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'rose' | 'primary' | 'ghost';
  brackets?: boolean;
}

export function DraftingButton({
  variant = 'rose',
  brackets = true,
  className = '',
  style,
  children,
  disabled,
  ...rest
}: DraftingButtonProps) {
  const variantStyles: Record<'rose' | 'primary' | 'ghost', React.CSSProperties> = {
    rose: {
      backgroundColor: 'var(--accent-rose-fill)',
      borderColor: 'var(--accent-rose-border)',
      color: 'var(--ink-loud)',
    },
    primary: {
      backgroundColor: 'var(--accent-primary)',
      borderColor: 'var(--accent-primary)',
      color: '#FFFFFF',
    },
    ghost: {
      backgroundColor: 'var(--surface-solid)',
      borderColor: 'var(--border)',
      color: 'var(--ink-loud)',
    },
  };

  return (
    <button
      disabled={disabled}
      className={`relative inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[4px] border font-ui text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        brackets ? 'drafting-brackets' : ''
      } ${className}`}
      style={{
        ...variantStyles[variant],
        ...style,
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
