'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Keyboard, X } from 'lucide-react';
import { DRAWER_EASE } from '@/components/ui/animate';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

const SHORTCUTS = [
  { key: '1 – 4', desc: 'Switch workspace routes' },
  { key: 'L', desc: 'Toggle layer panel' },
  { key: 'S / ⌘K', desc: 'Search ports & coordinates' },
  { key: 'CTRL+F', desc: 'Focus tactical search' },
  { key: 'R', desc: 'Reset globe camera' },
  { key: '?', desc: 'Show keyboard shortcuts' },
  { key: 'ESC', desc: 'Close topmost overlay' },
];

export default function KeyboardShortcuts() {
  const [isOpen, setIsOpen] = useState(false);
  const reduced = useReducedMotionPref();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as Element)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setIsOpen(false);
        return;
      }

      if (inInput) return;

      if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        e.preventDefault();
        setIsOpen((p) => !p);
      }
    };
    window.addEventListener('keydown', handler, { capture: true });
    return () => window.removeEventListener('keydown', handler, { capture: true });
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          data-escape-layer="shortcuts"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={reduced ? { duration: 0 } : { duration: 0.16 }}
          className="fixed inset-0 z-[1200] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--surface-scrim)' }}
          onClick={() => setIsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard Shortcuts"
        >
          <motion.div
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            transition={reduced ? { duration: 0 } : DRAWER_EASE}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[340px] rounded-[4px] border p-4 drafting-brackets"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              boxShadow: 'var(--shadow-editorial)',
            }}
          >
            <div className="flex items-center justify-between pb-3 mb-3 border-b" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center gap-2 font-display text-[14px] font-semibold" style={{ color: 'var(--ink-loud)' }}>
                <Keyboard className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
                <span>SHORTCUTS</span>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded-[3px] transition-colors cursor-pointer"
                style={{ color: 'var(--ink-muted)' }}
                aria-label="Close shortcuts"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2 mb-3">
              {SHORTCUTS.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-4 py-0.5">
                  <span className="font-ui text-[12px]" style={{ color: 'var(--ink-muted)' }}>
                    {s.desc}
                  </span>
                  <kbd
                    className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-[3px] border"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border)',
                      color: 'var(--ink-loud)',
                    }}
                  >
                    {s.key}
                  </kbd>
                </div>
              ))}
            </div>

            <div
              className="pt-2 border-t text-center font-ui text-[11px]"
              style={{ borderColor: 'var(--border)', color: 'var(--ink-muted)' }}
            >
              Press ? or Esc to close
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
