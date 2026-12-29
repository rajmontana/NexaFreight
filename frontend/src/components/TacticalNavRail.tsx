'use client';

import { memo, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import {
  Globe,
  Package2,
  Bell,
  LineChart,
  LogOut,
  User as UserIcon,
  Sun,
  Moon,
} from 'lucide-react';
import type { User } from '@/lib/nexafreight/types';
import { useAuthStore } from '@/store/useAuthStore';
import { useTheme } from '@/store/useThemeStore';
import { getAlerts } from '@/lib/nexafreight';
import { SPRING_SNAPPY } from '@/components/ui/animate';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

export type WorkspaceScreen = 'map' | 'shipments' | 'disruptions' | 'analytics' | 'calibration';

interface TacticalNavRailProps {
  activeScreen?: WorkspaceScreen;
  onSelectScreen?: (screen: WorkspaceScreen) => void;
  alertCount?: number;
  user?: User | null;
  onLogout?: () => void;
}

interface NavItemDef {
  key: string;
  href: string;
  label: string;
  sublabel: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  shortcut: string;
  badge?: number;
}

function TacticalNavRailComponent({
  activeScreen: legacyActiveScreen,
  onSelectScreen,
  alertCount: propAlertCount,
  user: propUser,
  onLogout: propOnLogout,
}: TacticalNavRailProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user: authUser, clearAuth, isAuthenticated, isHydrated } = useAuthStore();
  const { theme, toggleTheme } = useTheme();
  const reduced = useReducedMotionPref();
  const currentUser = propUser !== undefined ? propUser : authUser;

  const [internalAlertCount, setInternalAlertCount] = useState<number>(0);
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    if (!isHydrated || !isAuthenticated) return;
    let cancelled = false;
    const fetchCount = async () => {
      try {
        const res = await getAlerts({ status: 'OPEN' });
        if (!cancelled && res?.alerts) {
          setInternalAlertCount(res.open_count ?? res.total ?? res.alerts.length);
        }
      } catch {}
    };
    fetchCount();
    const iv = setInterval(fetchCount, 30000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [isHydrated, isAuthenticated]);

  const effectiveAlertCount = propAlertCount !== undefined ? propAlertCount : internalAlertCount;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as Element)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '1') router.push('/');
      if (e.key === '2') router.push('/shipments');
      if (e.key === '3') router.push('/alerts');
      if (e.key === '4') router.push('/insights');
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [router]);

  if (pathname === '/login') return null;
  if (!isHydrated || !isAuthenticated) return null;

  const navItems: NavItemDef[] = [
    {
      key: 'overview',
      href: '/',
      label: 'Control Tower',
      sublabel: 'Global map & live fleet',
      icon: Globe,
      shortcut: '1',
    },
    {
      key: 'shipments',
      href: '/shipments',
      label: 'Shipments',
      sublabel: 'Waybills, legs & milestones',
      icon: Package2,
      shortcut: '2',
    },
    {
      key: 'alerts',
      href: '/alerts',
      label: 'Alerts',
      sublabel: 'Disruptions & recovery',
      icon: Bell,
      shortcut: '3',
      badge: effectiveAlertCount > 0 ? effectiveAlertCount : undefined,
    },
    {
      key: 'insights',
      href: '/insights',
      label: 'Insights',
      sublabel: 'Margin, SLA & Scope-3 CO₂',
      icon: LineChart,
      shortcut: '4',
    },
  ];

  const formatBadge = (count: number) => (count > 99 ? '99+' : String(count));

  const handleLogout = () => {
    if (propOnLogout) {
      propOnLogout();
    } else {
      clearAuth();
      router.replace('/login');
    }
  };

  const isItemActive = (item: NavItemDef) => {
    if (legacyActiveScreen) {
      if (item.href === '/' && legacyActiveScreen === 'map') return true;
      if (item.href === '/shipments' && legacyActiveScreen === 'shipments') return true;
      if (item.href === '/alerts' && legacyActiveScreen === 'disruptions') return true;
      if (item.href === '/insights' && legacyActiveScreen === 'analytics') return true;
    }
    if (item.href === '/') {
      return pathname === '/';
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const handleNavClick = (item: NavItemDef) => {
    if (!onSelectScreen) return;
    if (item.href === '/') onSelectScreen('map');
    if (item.href === '/shipments') onSelectScreen('shipments');
    if (item.href === '/alerts') onSelectScreen('disruptions');
    if (item.href === '/insights') onSelectScreen('analytics');
  };

  return (
    <>
      {/* Desktop & Tablet Left Tactical Rail (>= 640px) */}
      <aside
        className="hidden sm:flex fixed left-0 top-0 bottom-0 w-[58px] z-[1060] flex-col justify-between items-center pt-3 pb-3 select-none border-r"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border)',
        }}
        aria-label="Tactical Workspace Navigation"
      >
        <div className="flex flex-col items-center gap-3 w-full">
          <Link
            href="/"
            className="w-8 h-8 flex items-center justify-center rounded-[7px] transition-transform hover:scale-105 overflow-hidden border"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
            }}
            title="NexaFreight Control Tower"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/nexafreight-mark.svg"
              alt="NexaFreight"
              className="w-full h-full object-cover"
            />
          </Link>

          <div className="w-5 h-[1px]" style={{ backgroundColor: 'var(--border)' }} />

          <nav className="flex flex-col gap-1 items-center w-full px-1.5">
            {navItems.map((item) => {
              const isActive = isItemActive(item);
              const Icon = item.icon;

              return (
                <Link
                  key={item.key}
                  href={item.href}
                  onClick={() => handleNavClick(item)}
                  className="relative group w-10 h-10 flex items-center justify-center rounded-[8px] transition-colors hover:bg-[var(--surface-solid)]/60"
                  style={{
                    color: isActive ? 'var(--ink-loud)' : 'var(--ink-muted)',
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={item.label}
                >
                  {isActive && (
                    <motion.span
                      layoutId="nav-active-pill"
                      transition={reduced ? { duration: 0 } : SPRING_SNAPPY}
                      className="absolute inset-0 rounded-[8px]"
                      style={{
                        backgroundColor: 'var(--surface-solid)',
                        boxShadow: '0 1px 2px rgba(28, 27, 24, 0.08), inset 0 0 0 1px var(--border)',
                        zIndex: 0,
                      }}
                    />
                  )}

                  {isActive && (
                    <span
                      className="absolute -left-[8px] top-2.5 bottom-2.5 w-[2.5px] rounded-r-full z-10"
                      style={{ backgroundColor: 'var(--accent-primary)' }}
                    />
                  )}

                  <Icon
                    className="relative z-10 transition-colors"
                    style={{
                      width: 17,
                      height: 17,
                      strokeWidth: isActive ? 1.85 : 1.55,
                    }}
                  />

                  {item.badge !== undefined && (
                    <span
                      className="absolute -top-0.5 -right-1 z-20 px-1 min-w-[16px] h-[15px] flex items-center justify-center rounded-full font-display text-[8.5px] font-semibold leading-none tabular-nums text-white"
                      style={{
                        backgroundColor: 'var(--status-crimson)',
                        boxShadow: '0 0 0 2px var(--bg-subtle)',
                      }}
                    >
                      {formatBadge(item.badge)}
                    </span>
                  )}

                  <div
                    className="pointer-events-none absolute left-[54px] top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-[1200] whitespace-nowrap px-2.5 py-1.5 rounded-[4px] flex flex-col gap-0.5 border"
                    style={{
                      backgroundColor: 'var(--surface-solid)',
                      color: 'var(--ink-loud)',
                      borderColor: 'var(--border-strong)',
                      boxShadow: 'var(--shadow-editorial)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-ui text-[12px] font-semibold">{item.label}</span>
                      <span
                        className="font-mono text-[9px] px-1 py-0.5 rounded-[2px] border"
                        style={{
                          borderColor: 'var(--border)',
                          color: 'var(--ink-muted)',
                        }}
                      >
                        [{item.shortcut}]
                      </span>
                    </div>
                    <span className="font-ui text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      {item.sublabel}
                    </span>
                  </div>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-2 w-full px-1.5 pt-2 flex-shrink-0">
          <div className="w-6 h-[1px]" style={{ backgroundColor: 'var(--border)' }} />

          {/* Light / Night Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="w-10 h-10 flex items-center justify-center rounded-[4px] border transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--ink-loud)',
            }}
            title={theme === 'light' ? 'Switch to Night Mode (Obsidian + GlobeView)' : 'Switch to Light Mode (Felt Editorial)'}
            aria-label={theme === 'light' ? 'Switch to Night Mode' : 'Switch to Light Mode'}
          >
            {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>

          {/* Operator Profile Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProfileOpen((v) => !v)}
              onBlur={() => setTimeout(() => setProfileOpen(false), 180)}
              className="w-10 h-10 flex items-center justify-center rounded-[4px] border transition-colors cursor-pointer"
              style={{
                backgroundColor: 'var(--surface-solid)',
                borderColor: profileOpen ? 'var(--accent-primary)' : 'var(--border)',
                color: 'var(--ink-loud)',
              }}
              title={currentUser?.email || 'Operator'}
              aria-label="Operator profile"
              aria-expanded={profileOpen}
            >
              <UserIcon className="w-4 h-4" />
            </button>

            {profileOpen && (
              <div
                className="absolute left-[54px] bottom-0 z-[1200] w-56 p-3 rounded-[4px] border flex flex-col gap-1"
                style={{
                  backgroundColor: 'var(--surface-solid)',
                  color: 'var(--ink-loud)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: 'var(--shadow-editorial)',
                }}
              >
                <span className="font-ui text-[12px] font-semibold truncate">
                  {currentUser?.full_name || 'Operator'}
                </span>
                <span className="font-mono text-[10px] truncate" style={{ color: 'var(--ink-muted)' }}>
                  {currentUser?.email || 'operator@nexafreight.local'}
                </span>
                <div className="mt-1 pt-1.5 border-t flex items-center justify-between" style={{ borderColor: 'var(--border)' }}>
                  <span className="font-ui text-[10.5px] font-medium" style={{ color: 'var(--status-jade)' }}>
                    Role: {currentUser?.role ? currentUser.role.charAt(0) + currentUser.role.slice(1).toLowerCase() : 'Operator'}
                  </span>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-10 h-10 flex items-center justify-center rounded-[4px] transition-colors cursor-pointer hover:text-[var(--status-crimson)]"
            style={{ color: 'var(--ink-muted)' }}
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Dock (< 640px, 56px height, >= 44x44px targets) */}
      <nav
        className="flex sm:hidden fixed bottom-0 left-0 right-0 h-[56px] z-[1060] items-center justify-around px-1 border-t select-none"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border)',
        }}
        aria-label="Mobile Navigation"
      >
        {navItems.map((item) => {
          const isActive = isItemActive(item);
          const Icon = item.icon;
          return (
            <Link
              key={item.key}
              href={item.href}
              onClick={() => handleNavClick(item)}
              className="relative min-w-[44px] min-h-[44px] px-2 flex flex-col items-center justify-center rounded-[4px] gap-0.5"
              style={{
                color: isActive ? 'var(--accent-primary)' : 'var(--ink-muted)',
                backgroundColor: isActive ? 'var(--surface-solid)' : 'transparent',
              }}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.label}
            >
              <Icon style={{ width: 17, height: 17, strokeWidth: isActive ? 1.85 : 1.55 }} />
              <span className="font-ui text-[10px] font-medium leading-none">{item.label.split(' ')[0]}</span>
              {item.badge !== undefined && (
                <span
                  className="absolute top-0.5 right-0.5 px-1 min-w-[14px] h-[14px] flex items-center justify-center rounded-full font-display text-[8px] font-semibold leading-none tabular-nums text-white"
                  style={{
                    backgroundColor: 'var(--status-crimson)',
                    boxShadow: '0 0 0 1.5px var(--bg-subtle)',
                  }}
                >
                  {formatBadge(item.badge)}
                </span>
              )}
            </Link>
          );
        })}

        <button
          type="button"
          onClick={toggleTheme}
          className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center rounded-[4px] gap-0.5"
          style={{ color: 'var(--ink-loud)' }}
          aria-label={theme === 'light' ? 'Switch to Night Mode' : 'Switch to Light Mode'}
        >
          {theme === 'light' ? <Moon style={{ width: 16, height: 16 }} /> : <Sun style={{ width: 16, height: 16 }} />}
          <span className="font-ui text-[10px] font-medium leading-none">{theme === 'light' ? 'Night' : 'Light'}</span>
        </button>

        <button
          type="button"
          onClick={handleLogout}
          className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center rounded-[4px] gap-0.5"
          style={{ color: 'var(--status-crimson)' }}
          aria-label="Sign Out"
        >
          <LogOut style={{ width: 16, height: 16 }} />
          <span className="font-ui text-[10px] font-medium leading-none">Exit</span>
        </button>
      </nav>
    </>
  );
}

export const TacticalNavRail = memo(TacticalNavRailComponent);
export default TacticalNavRail;
