'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Sparkles,
  X,
  ArrowUp,
  Copy,
  Check,
  Trash2,
  FileText,
  Lightbulb,
} from 'lucide-react';
import { askCopilot } from '@/lib/nexafreight';
import { useAuthStore } from '@/store/useAuthStore';
import { ProvenanceChip } from './ProvenanceBadge';
import CopilotMarkdown from './CopilotMarkdown';
import { DRAWER_EASE, SlidingTabPill, SPRING_SNAPPY } from '@/components/ui/animate';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

interface Message {
  id: string;
  sender: 'user' | 'copilot';
  text: string;
  timestamp: string;
  provenance?: 'REAL' | 'CALIBRATED' | 'DERIVED' | 'SIMULATED';
}

interface CopilotQuickDockProps {
  activeShipmentId?: string | null;
}

type DockMode = 'sidebar' | 'floating' | 'fullscreen';

function getContextualPrompts(pathname: string | null, shipmentId?: string): string[] {
  if (shipmentId) {
    return [
      `Summarize delay risk & SLA posture for ${shipmentId.slice(0, 8)}`,
      'Compare reroute cost vs. waiting on the current corridor',
      'Explain demurrage & carbon impact on this waybill',
    ];
  }
  if (pathname?.startsWith('/alerts')) {
    return [
      'Rank open disruptions by financial exposure',
      'Which alerts need immediate reroute approval?',
      'Summarize SLA penalty exposure across active incidents',
    ];
  }
  if (pathname?.startsWith('/shipments')) {
    return [
      'Which shipments are at highest risk of SLA breach?',
      'Compare sea vs. air delay variance on active lanes',
      'Summarize overdue and delayed waybills',
    ];
  }
  if (pathname?.startsWith('/insights')) {
    return [
      'Highlight key margin & SLA takeaways from this period',
      'Where can we reduce Scope-3 CO₂ emissions fastest?',
      'Summarize pending 30-day financial exposure',
    ];
  }
  return [
    'What is our total active disruption exposure?',
    'Which corridors are exceeding SLA thresholds?',
    'Explain demurrage penalties for delayed shipments',
  ];
}

function makeWelcomeMessage(): Message {
  return {
    id: 'welcome',
    sender: 'copilot',
    text: 'Ask about live shipment telemetry, SLA risk, demurrage penalties, or 3-way reroute trade-offs.',
    timestamp: 'Ready',
    provenance: 'REAL',
  };
}

export default function CopilotQuickDock({ activeShipmentId }: CopilotQuickDockProps) {
  const pathname = usePathname();
  const reduced = useReducedMotionPref();
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const resolvedShipmentId = useMemo(() => {
    if (activeShipmentId) return activeShipmentId;
    if (pathname?.startsWith('/shipments/')) {
      const segment = pathname.slice('/shipments/'.length).split('/')[0];
      if (segment) {
        try {
          return decodeURIComponent(segment);
        } catch {
          return segment;
        }
      }
    }
    return undefined;
  }, [activeShipmentId, pathname]);

  const { isAuthenticated, isHydrated } = useAuthStore();

  const [isOpen, setIsOpen] = useState(false);
  const [dockMode, setDockMode] = useState<DockMode>('sidebar');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [messages, setMessages] = useState<Message[]>([makeWelcomeMessage()]);

  const prompts = useMemo(
    () => getContextualPrompts(pathname, resolvedShipmentId),
    [pathname, resolvedShipmentId]
  );

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  // Single-topmost Escape handling
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        document.querySelector('[data-escape-layer="shortcuts"]') ||
        document.querySelector('[data-escape-layer="search"]') ||
        document.querySelector('[data-escape-layer="reroute"]')
      ) {
        return;
      }
      e.stopImmediatePropagation();
      if (dockMode === 'fullscreen') {
        setDockMode('sidebar');
      } else {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, dockMode]);

  if (pathname === '/login') return null;
  if (!isHydrated || !isAuthenticated) return null;

  const contextLabel = resolvedShipmentId
    ? `Waybill ${resolvedShipmentId.slice(0, 8).toUpperCase()}`
    : pathname === '/'
      ? 'Control Tower'
      : pathname?.startsWith('/shipments')
        ? 'Shipments'
        : pathname?.startsWith('/alerts')
          ? 'Disruptions'
          : pathname?.startsWith('/insights')
            ? 'Insights'
            : 'Fleet';

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const handleClear = () => {
    setMessages([makeWelcomeMessage()]);
    setShowSuggestions(true);
  };

  const handleSend = async (questionText?: string) => {
    const textToSend = (questionText || input).trim();
    if (!textToSend || loading) return;

    const nowLabel = new Date().toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const userMsg: Message = {
      id: String(Date.now()),
      sender: 'user',
      text: textToSend,
      timestamp: nowLabel,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      let query = textToSend;
      if (textToSend.toLowerCase().includes('summarize this page')) {
        query = `Provide a concise executive supply-chain summary of current operational state for ${contextLabel}. Highlight active risk and recommended interventions.`;
      }

      const res = await askCopilot(resolvedShipmentId || undefined, query);

      const botMsg: Message = {
        id: String(Date.now() + 1),
        sender: 'copilot',
        text: res.answer || 'Decision guidance generated based on operational telemetry.',
        timestamp: new Date().toLocaleTimeString('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
        provenance: (res.provenance as Message['provenance']) || 'DERIVED',
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err: unknown) {
      const msgText = err instanceof Error ? err.message : 'Query dispatched.';
      const errorMsg: Message = {
        id: String(Date.now() + 1),
        sender: 'copilot',
        text:
          msgText.includes('503') || msgText.includes('network')
            ? 'Copilot service is temporarily unavailable. Check backend connection and retry.'
            : `Rule-based guidance: active corridor risk is being monitored. (${msgText})`,
        timestamp: new Date().toLocaleTimeString('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
        provenance: 'DERIVED',
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setLoading(false);
    }
  };

  const dockOptions: Array<{ value: DockMode; label: string }> = [
    { value: 'sidebar', label: 'Side' },
    { value: 'floating', label: 'Float' },
    { value: 'fullscreen', label: 'Full' },
  ];

  const renderChatContent = (isFull: boolean) => (
    <>
      {/* Theme-Integrated Editorial Header */}
      <div
        className="flex items-center justify-between gap-2 px-4 py-3 border-b flex-shrink-0"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border)',
          color: 'var(--ink-loud)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-7 h-7 rounded-[7px] border flex items-center justify-center flex-shrink-0"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border-strong)',
              color: 'var(--accent-primary)',
            }}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-[14px] font-semibold tracking-[-0.02em] leading-tight truncate">
              Copilot
            </div>
            <div className="flex items-center gap-1.5 font-ui text-[10.5px] leading-tight" style={{ color: 'var(--ink-muted)' }}>
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: 'var(--status-jade)' }}
              />
              <span className="truncate">{contextLabel}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <SlidingTabPill<DockMode>
            options={dockOptions}
            value={dockMode}
            onChange={setDockMode}
            layoutId="copilot-dock-mode"
            size="sm"
          />

          <button
            type="button"
            onClick={handleClear}
            className="p-1.5 rounded-[6px] hover:bg-[var(--surface-solid)] transition-colors cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
            title="Clear conversation"
            aria-label="Clear conversation"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="p-1.5 rounded-[6px] hover:bg-[var(--surface-solid)] transition-colors cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
            title="Close Copilot"
            aria-label="Close Copilot"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Quick Actions Bar */}
      <div
        className="px-3.5 py-2 border-b flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-shrink-0"
        style={{
          backgroundColor: 'var(--surface-raised)',
          borderColor: 'var(--border)',
        }}
      >
        <button
          type="button"
          onClick={() => handleSend('Summarize this page')}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-ui text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer hover:border-[var(--accent-primary)] disabled:opacity-50"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: 'var(--ink-body)',
          }}
        >
          <FileText className="w-3 h-3" style={{ color: 'var(--accent-primary)' }} />
          Summarize view
        </button>

        <button
          type="button"
          onClick={() => setShowSuggestions((v) => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-ui text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer hover:border-[var(--accent-primary)]"
          style={{
            backgroundColor: showSuggestions
              ? 'color-mix(in srgb, var(--accent-primary) 10%, var(--surface-solid))'
              : 'var(--surface-solid)',
            borderColor: showSuggestions ? 'var(--accent-primary)' : 'var(--border)',
            color: showSuggestions ? 'var(--accent-primary)' : 'var(--ink-body)',
          }}
        >
          <Lightbulb className="w-3 h-3" />
          Suggestions
        </button>
      </div>

      {/* Message Stream */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3 font-ui"
        style={{ backgroundColor: 'var(--surface-solid)' }}
      >
        {messages.map((msg) => (
          <motion.div
            key={msg.id}
            initial={reduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduced ? { duration: 0 } : SPRING_SNAPPY}
            className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div className="flex items-center gap-1.5 mb-1 px-0.5">
              <span className="font-ui text-[10.5px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                {msg.sender === 'user' ? 'You' : 'Copilot'} · {msg.timestamp}
              </span>
              {msg.sender === 'copilot' && msg.provenance && (
                <ProvenanceChip provenance={msg.provenance} size="xs" />
              )}
              {msg.sender === 'copilot' && msg.id !== 'welcome' && (
                <button
                  type="button"
                  onClick={() => handleCopy(msg.id, msg.text)}
                  className="p-0.5 rounded hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                  style={{ color: 'var(--ink-muted)' }}
                  title="Copy answer"
                  aria-label="Copy answer"
                >
                  {copiedId === msg.id ? (
                    <Check className="w-3 h-3" style={{ color: 'var(--status-jade)' }} />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              )}
            </div>

            <div
              className={`px-3.5 py-2.5 rounded-[10px] text-[12.5px] leading-relaxed border ${
                isFull ? 'max-w-[78%]' : 'max-w-[92%]'
              }`}
              style={{
                backgroundColor:
                  msg.sender === 'user' ? 'var(--ink-loud)' : 'var(--bg-subtle)',
                color: msg.sender === 'user' ? 'var(--surface-solid)' : 'var(--ink-body)',
                borderColor:
                  msg.sender === 'user' ? 'var(--ink-loud)' : 'var(--border)',
                whiteSpace: msg.sender === 'user' ? 'pre-wrap' : 'normal',
              }}
            >
              {msg.sender === 'copilot' ? (
                <CopilotMarkdown content={msg.text} />
              ) : (
                msg.text
              )}
            </div>
          </motion.div>
        ))}

        {loading && (
          <div
            className="inline-flex items-center gap-2 px-3 py-2 rounded-[10px] border font-ui text-[12px]"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border)',
              color: 'var(--ink-muted)',
            }}
          >
            <span className="inline-flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ backgroundColor: 'var(--accent-primary)', animationDelay: '0ms' }} />
              <span className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ backgroundColor: 'var(--accent-primary)', animationDelay: '120ms' }} />
              <span className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ backgroundColor: 'var(--accent-primary)', animationDelay: '240ms' }} />
            </span>
            <span>Analyzing telemetry &amp; trade-offs…</span>
          </div>
        )}
      </div>

      {/* Collapsible Context-Aware Prompts */}
      <AnimatePresence initial={false}>
        {showSuggestions && (
          <motion.div
            initial={reduced ? { opacity: 1 } : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.16 }}
            className="border-t overflow-hidden flex-shrink-0"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border)',
            }}
          >
            <div className="p-2.5 flex flex-col gap-1.5">
              {prompts.map((prompt, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSend(prompt)}
                  disabled={loading}
                  className="text-left px-3 py-1.5 rounded-[7px] border font-ui text-[11.5px] transition-colors truncate cursor-pointer disabled:opacity-50 hover:border-[var(--accent-primary)] hover:bg-[var(--surface-raised)]"
                  style={{
                    backgroundColor: 'var(--surface-solid)',
                    borderColor: 'var(--border)',
                    color: 'var(--ink-body)',
                  }}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Clean Composer Input */}
      <div
        className="p-3 border-t flex items-center gap-2 flex-shrink-0"
        style={{
          backgroundColor: 'var(--surface-solid)',
          borderColor: 'var(--border)',
        }}
      >
        <input
          type="text"
          placeholder={`Ask about ${contextLabel.toLowerCase()}…`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSend()}
          className="flex-1 h-9 px-3 font-ui text-[12.5px] rounded-[8px] border focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border)',
            color: 'var(--ink-loud)',
          }}
        />

        <motion.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.94 }}
          onClick={() => handleSend()}
          disabled={loading || !input.trim()}
          className="w-9 h-9 rounded-[8px] flex items-center justify-center transition-opacity disabled:opacity-35 cursor-pointer hover:opacity-90 shrink-0"
          style={{
            backgroundColor: 'var(--ink-loud)',
            color: 'var(--surface-solid)',
          }}
          aria-label="Send message"
        >
          <ArrowUp className="w-4 h-4" />
        </motion.button>
      </div>
    </>
  );

  return (
    <>
      <AnimatePresence>
        {isOpen && dockMode === 'sidebar' && (
          <motion.aside
            key="copilot-sidebar"
            data-escape-layer="copilot"
            initial={reduced ? { opacity: 1 } : { opacity: 0, x: 36 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, x: 36 }}
            transition={reduced ? { duration: 0 } : DRAWER_EASE}
            className="fixed top-0 right-0 bottom-0 w-[410px] max-w-[95vw] h-screen z-[1080] flex flex-col border-l"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              boxShadow: 'var(--shadow-editorial)',
            }}
            aria-label="Nexa Copilot Sidebar"
          >
            {renderChatContent(false)}
          </motion.aside>
        )}

        {isOpen && dockMode === 'fullscreen' && (
          <motion.div
            key="copilot-fullscreen"
            data-escape-layer="copilot"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.18 }}
            className="fixed inset-0 z-[1090] flex items-center justify-center p-3 md:p-6"
            style={{ backgroundColor: 'var(--surface-scrim)' }}
            aria-modal="true"
            role="dialog"
          >
            <motion.div
              initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
              transition={reduced ? { duration: 0 } : DRAWER_EASE}
              className="w-full max-w-4xl h-full max-h-[88vh] rounded-[12px] flex flex-col overflow-hidden border"
              style={{
                backgroundColor: 'var(--surface-solid)',
                borderColor: 'var(--border)',
                boxShadow: 'var(--shadow-editorial)',
              }}
            >
              {renderChatContent(true)}
            </motion.div>
          </motion.div>
        )}

        {isOpen && dockMode === 'floating' && (
          <motion.div
            key="copilot-floating"
            data-escape-layer="copilot"
            initial={reduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.98 }}
            transition={reduced ? { duration: 0 } : DRAWER_EASE}
            className="fixed bottom-[118px] sm:bottom-16 right-4 z-[1080] flex flex-col items-end"
          >
            <div
              className="w-[380px] max-w-[calc(100vw-32px)] h-[500px] max-h-[72vh] rounded-[12px] flex flex-col overflow-hidden border"
              style={{
                backgroundColor: 'var(--surface-solid)',
                borderColor: 'var(--border)',
                boxShadow: 'var(--shadow-editorial)',
              }}
            >
              {renderChatContent(false)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Theme-Blended Floating Trigger Pill */}
      <AnimatePresence>
        {!isOpen && (
          <motion.div
            initial={reduced ? { opacity: 1 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
            transition={reduced ? { duration: 0 } : { duration: 0.16 }}
            className="fixed bottom-[68px] sm:bottom-4 right-4 z-[1050] select-none"
          >
            <motion.button
              type="button"
              whileTap={reduced ? undefined : { scale: 0.96 }}
              onClick={() => setIsOpen(true)}
              className="flex items-center gap-2 h-9 px-3.5 rounded-full border backdrop-blur-md transition-colors cursor-pointer hover:border-[var(--accent-primary)]"
              style={{
                backgroundColor: 'var(--surface-glass)',
                borderColor: 'var(--border-strong)',
                color: 'var(--ink-loud)',
                boxShadow: 'var(--shadow-editorial)',
              }}
              title="Open Copilot"
              aria-expanded={isOpen}
            >
              <Sparkles
                className="w-3.5 h-3.5"
                style={{ color: 'var(--accent-primary)' }}
              />
              <span className="font-ui text-[12px] font-medium whitespace-nowrap">
                Ask Copilot
              </span>
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
