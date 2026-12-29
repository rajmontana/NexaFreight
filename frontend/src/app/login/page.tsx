'use client';

import { useState, useRef, useEffect, useSyncExternalStore, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Eye, EyeOff, Sun, Moon, AlertTriangle } from 'lucide-react';
import LoginGlobeBackdrop from '@/components/auth/LoginGlobeBackdrop';
import { DRAWER_EASE } from '@/components/ui/animate';
import { login, getCurrentUser } from '@/lib/nexafreight/client';
import { NexaHttpError, NexaNetworkError } from '@/lib/nexafreight/errors';
import { useAuthStore } from '@/store/useAuthStore';
import { useTheme } from '@/store/useThemeStore';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

const DEMO_EMAIL = 'operator@nexafreight.local';
const DEMO_PASSWORD = 'password123';

function DraftingTicks({ color }: { color: string }) {
  const base = 'pointer-events-none absolute w-[10px] h-[10px] z-20';
  return (
    <>
      <span
        aria-hidden="true"
        className={`${base} -top-[1px] -left-[1px]`}
        style={{ borderTop: `1px solid ${color}`, borderLeft: `1px solid ${color}` }}
      />
      <span
        aria-hidden="true"
        className={`${base} -top-[1px] -right-[1px]`}
        style={{ borderTop: `1px solid ${color}`, borderRight: `1px solid ${color}` }}
      />
      <span
        aria-hidden="true"
        className={`${base} -bottom-[1px] -left-[1px]`}
        style={{ borderBottom: `1px solid ${color}`, borderLeft: `1px solid ${color}` }}
      />
      <span
        aria-hidden="true"
        className={`${base} -bottom-[1px] -right-[1px]`}
        style={{ borderBottom: `1px solid ${color}`, borderRight: `1px solid ${color}` }}
      />
    </>
  );
}

function subscribeSearch(callback: () => void) {
  window.addEventListener('popstate', callback);
  return () => window.removeEventListener('popstate', callback);
}

function getExpiredNoticeSnapshot() {
  return new URLSearchParams(window.location.search).get('reason') === 'expired';
}

function getExpiredNoticeServerSnapshot() {
  return false;
}

function LoginForm() {
  const router = useRouter();
  const { setAuth } = useAuthStore();
  const { theme, toggleTheme } = useTheme();
  const reduced = useReducedMotionPref();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [demoFilled, setDemoFilled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const expiredNotice = useSyncExternalStore(
    subscribeSearch,
    getExpiredNoticeSnapshot,
    getExpiredNoticeServerSnapshot
  );

  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  const canSubmit = !loading && email.trim().length > 0 && password.length > 0;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setError(null);
    setLoading(true);

    try {
      const loginResp = await login(email.trim(), password);
      const user = await getCurrentUser();
      setAuth(loginResp.access_token, user);
      router.push('/');
    } catch (err) {
      if (err instanceof NexaHttpError && err.status === 429) {
        setError('Too many failed attempts. Please wait 60 seconds and try again.');
      } else if (err instanceof NexaHttpError && err.isUnauthorized) {
        setError('Incorrect email or password. Please check your credentials.');
      } else if (err instanceof NexaNetworkError) {
        const detail = err.cause instanceof Error ? err.cause.message : String(err.cause ?? '');
        setError(
          `Unable to reach the server (${detail || 'offline'}). Please check your connection.`
        );
      } else if (err instanceof NexaHttpError) {
        setError(`Request failed (${err.status}): ${err.detail}`);
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  function handleFillDemo() {
    setEmail(DEMO_EMAIL);
    setPassword(DEMO_PASSWORD);
    setError(null);
    setDemoFilled(true);
    emailRef.current?.focus();
  }

  const isNight = theme === 'night';

  // CSS-variable backed frosted glass tokens so pre-hydration Night Mode never flashes light
  const cardBg = 'var(--login-card-bg)';
  const cardShadow = 'var(--login-card-shadow)';
  const pillBg = 'var(--login-pill-bg)';
  const tickColor = 'var(--login-tick)';
  const inputBg = 'var(--login-input-bg)';
  const inputBorder = 'var(--login-input-border)';
  const dividerColor = 'var(--login-divider)';

  const primaryBtnStyle = canSubmit
    ? {
        backgroundColor: 'var(--login-btn-active-bg)',
        color: 'var(--login-btn-active-fg)',
        borderColor: 'var(--login-btn-active-bg)',
      }
    : {
        backgroundColor: 'var(--login-btn-disabled-bg)',
        color: 'var(--login-btn-disabled-fg)',
        borderColor: 'var(--login-btn-disabled-border)',
      };

  const errorTextColor = isNight ? '#F78A9A' : '#962235';
  const expiredTextColor = isNight ? '#F0C66B' : '#854014';

  return (
    <div className="relative min-h-screen w-full flex flex-col items-center justify-center px-4 py-16 overflow-hidden">
      {/* Huge interactive animated freight-globe backdrop */}
      <LoginGlobeBackdrop />

      {/* Quiet floating theme toggle (top-right) */}
      <div className="fixed top-4 right-4 z-30">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isNight ? 'Switch to light theme' : 'Switch to night theme'}
          title={isNight ? 'Switch to Light Paper theme' : 'Switch to Night theme'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border font-ui text-[12px] font-medium cursor-pointer transition-colors hover:border-[var(--border-strong)]"
          style={{
            backgroundColor: pillBg,
            borderColor: 'var(--border)',
            color: 'var(--ink-loud)',
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
          }}
        >
          {isNight ? (
            <>
              <Sun className="w-3.5 h-3.5" strokeWidth={1.8} style={{ color: '#F0C66B' }} />
              <span>Light</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5" strokeWidth={1.8} style={{ color: '#254685' }} />
              <span>Night</span>
            </>
          )}
        </button>
      </div>

      {/* ── Centered frosted architectural sign-in card ── */}
      <motion.main
        role="main"
        aria-label="Sign in to NexaFreight"
        initial={reduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={reduced ? { duration: 0 } : DRAWER_EASE}
        className="relative z-20 w-full max-w-[400px] rounded-[6px] border px-7 py-9 sm:px-9 sm:py-10 backdrop-blur-xl"
        style={{
          backgroundColor: cardBg,
          borderColor: 'var(--border)',
          boxShadow: cardShadow,
          WebkitBackdropFilter: 'blur(20px)',
        }}
      >
        <DraftingTicks color={tickColor} />

        {/* Brand mark & editorial title */}
        <header className="text-center mb-7">
          <div className="inline-flex items-center justify-center gap-2.5 mb-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={isNight ? '/nexafreight-mark-mono.svg' : '/nexafreight-mark.svg'}
              alt="NexaFreight"
              className={`w-8 h-8 block shrink-0 ${isNight ? '' : 'rounded-[7px]'}`}
              style={
                isNight
                  ? {
                      filter: 'invert(1) hue-rotate(180deg)',
                      mixBlendMode: 'screen',
                    }
                  : undefined
              }
            />
            <span
              className="font-display text-[22px] font-semibold tracking-[-0.03em] leading-none"
              style={{ color: 'var(--ink-loud)' }}
            >
              NexaFreight
            </span>
          </div>

          <p className="text-[14px] leading-snug" style={{ color: 'var(--ink-body)' }}>
            <span className="font-display font-medium">Global freight, </span>
            <span
              className="font-serif-editorial text-[16px]"
              style={{ color: 'var(--ink-loud)' }}
            >
              observed.
            </span>
          </p>
        </header>

        {/* Expired session notice */}
        {expiredNotice && (
          <div
            role="status"
            className="mb-5 px-3.5 py-2.5 rounded-[5px] border flex items-start gap-2.5 font-ui text-[12.5px] leading-snug"
            style={{
              backgroundColor: isNight
                ? 'rgba(212, 160, 50, 0.14)'
                : 'rgba(167, 83, 27, 0.08)',
              borderColor: isNight
                ? 'rgba(240, 198, 107, 0.35)'
                : 'rgba(133, 64, 20, 0.28)',
              color: expiredTextColor,
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>Your session expired. Sign in again to continue.</span>
          </div>
        )}

        {/* Calm sign-in form */}
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="nf-email"
              className="block font-ui text-[12.5px] font-medium mb-1.5"
              style={{ color: 'var(--ink-loud)' }}
            >
              Email
            </label>
            <input
              id="nf-email"
              ref={emailRef}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (demoFilled) setDemoFilled(false);
              }}
              placeholder="name@company.com"
              disabled={loading}
              aria-describedby={error ? 'nf-error' : undefined}
              className="w-full h-10 px-3.5 rounded-[5px] border font-ui text-[13.5px] transition-colors focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-60"
              style={{
                backgroundColor: inputBg,
                borderColor: inputBorder,
                color: 'var(--ink-loud)',
              }}
            />
          </div>

          <div>
            <label
              htmlFor="nf-password"
              className="block font-ui text-[12.5px] font-medium mb-1.5"
              style={{ color: 'var(--ink-loud)' }}
            >
              Password
            </label>
            <div className="relative flex items-center">
              <input
                id="nf-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (demoFilled) setDemoFilled(false);
                }}
                placeholder="Enter your password"
                disabled={loading}
                className="w-full h-10 pl-3.5 pr-10 rounded-[5px] border font-ui text-[13.5px] transition-colors focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-60"
                style={{
                  backgroundColor: inputBg,
                  borderColor: inputBorder,
                  color: 'var(--ink-loud)',
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                title={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 p-1 rounded-[4px] cursor-pointer transition-opacity hover:opacity-100 opacity-75"
                style={{ color: 'var(--ink-body)' }}
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" strokeWidth={1.75} />
                ) : (
                  <Eye className="w-4 h-4" strokeWidth={1.75} />
                )}
              </button>
            </div>
          </div>

          {/* Inline error feedback */}
          <AnimatePresence mode="wait">
            {error && (
              <motion.div
                id="nf-error"
                role="alert"
                aria-live="assertive"
                initial={reduced ? { opacity: 1 } : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                transition={{ duration: 0.16 }}
                className="overflow-hidden"
              >
                <div
                  className="flex items-start gap-2 px-3 py-2.5 rounded-[5px] border font-ui text-[12.5px] leading-snug"
                  style={{
                    backgroundColor: isNight
                      ? 'rgba(229, 77, 98, 0.13)'
                      : 'rgba(182, 50, 69, 0.08)',
                    borderColor: isNight
                      ? 'rgba(247, 138, 154, 0.35)'
                      : 'rgba(150, 34, 53, 0.28)',
                    color: errorTextColor,
                  }}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Single calm high-contrast submit button */}
          <button
            id="nf-submit"
            type="submit"
            disabled={!canSubmit}
            className="w-full h-10 mt-1 rounded-[5px] border font-ui text-[13.5px] font-medium transition-all cursor-pointer disabled:cursor-not-allowed"
            style={primaryBtnStyle}
          >
            {loading ? (
              <span className="inline-flex items-center justify-center gap-2">
                <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                <span>Signing in…</span>
              </span>
            ) : (
              'Sign in'
            )}
          </button>
        </form>

        {/* Quiet minimal one-line demo workspace helper */}
        <footer
          className="mt-6 pt-5 border-t text-center"
          style={{ borderColor: dividerColor }}
        >
          <p
            className="font-ui text-[12.5px] flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1"
            style={{ color: isNight ? '#B8C0CE' : '#525047' }}
          >
            <span>Demo workspace?</span>
            <button
              type="button"
              onClick={handleFillDemo}
              title={`Populate ${DEMO_EMAIL}`}
              className="font-medium underline underline-offset-[3px] cursor-pointer transition-opacity hover:opacity-80"
              style={{
                color: isNight ? '#9CC6FF' : '#1F4D74',
                textDecorationColor: isNight
                  ? 'rgba(156, 198, 255, 0.45)'
                  : 'rgba(31, 77, 116, 0.35)',
              }}
            >
              Fill operator credentials
            </button>
          </p>
          {demoFilled && (
            <p
              className="mt-1.5 font-mono text-[11px]"
              style={{ color: isNight ? '#9DA7B8' : '#5B594F' }}
            >
              {DEMO_EMAIL}
            </p>
          )}
        </footer>
      </motion.main>

      {/* Subtle bottom-center context caption pill */}
      <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-20 px-4 w-full max-w-fit pointer-events-none">
        <div
          className="inline-flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-full border font-ui text-[11.5px] sm:text-[12px] whitespace-nowrap"
          style={{
            backgroundColor: pillBg,
            borderColor: 'var(--border)',
            color: isNight ? '#D4DAE5' : '#312F27',
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
          }}
        >
          <span
            aria-hidden="true"
            className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: isNight ? '#3EC9A7' : '#0F6B5B' }}
          />
          <span>Sea · Air · Road · Rail — Live multimodal corridors</span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return <LoginForm />;
}
