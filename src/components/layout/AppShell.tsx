import React, { useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Settings,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { Button } from '../ui/Button';

interface AppShellProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  activeTaskCount?: number;
  children: React.ReactNode;
}

interface NavItem {
  path: string;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  match: (p: string) => boolean;
}

export function AppShell({
  currentPath,
  onNavigate,
  activeTaskCount = 0,
  children,
}: AppShellProps) {
  const { user, logout } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: NavItem[] = [
    { path: '/', label: 'Overview', Icon: LayoutDashboard, match: (p) => p === '/' },
    { path: '/chats', label: 'Chats', Icon: MessageSquare, match: (p) => p.startsWith('/chats') },
    {
      path: '/connections',
      label: 'Connections',
      Icon: Database,
      match: (p) => p.startsWith('/connections'),
    },
    {
      path: '/datasets',
      label: 'Datasets',
      Icon: FileSpreadsheet,
      match: (p) => p.startsWith('/datasets'),
    },
    { path: '/tasks', label: 'Tasks', Icon: Activity, match: (p) => p.startsWith('/tasks') },
    {
      path: '/settings',
      label: 'Settings',
      Icon: Settings,
      match: (p) => p.startsWith('/settings'),
    },
  ];

  if (user?.role === 'admin') {
    navItems.push({
      path: '/admin',
      label: 'Admin',
      Icon: Shield,
      match: (p) => p.startsWith('/admin'),
    });
  }

  const handleNav = (p: string) => {
    onNavigate(p);
    setMobileOpen(false);
  };

  const renderNavLinks = (isCollapsed: boolean) => (
    <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
      {navItems.map((item) => {
        const active = item.match(currentPath);
        const { Icon } = item;
        return (
          <button
            key={item.path}
            type="button"
            onClick={() => handleNav(item.path)}
            title={isCollapsed ? item.label : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
              active
                ? 'bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {!isCollapsed && <span className="truncate">{item.label}</span>}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:flex flex-col shrink-0 border-r border-[var(--border-default)] bg-[var(--bg-surface)] transition-[width] duration-200 ${
          collapsed ? 'w-[76px]' : 'w-[252px]'
        }`}
      >
        <div className="h-[68px] px-4 flex items-center justify-between border-b border-[var(--border-default)]">
          <button
            type="button"
            onClick={() => handleNav('/')}
            className="flex items-center gap-2.5 min-w-0"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#8B5CF6] flex items-center justify-center text-white shrink-0 shadow-sm">
              <Database className="w-4 h-4" />
            </div>
            {!collapsed && (
              <span className="font-display font-bold tracking-tight text-base truncate">
                IntelliData-AI
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {renderNavLinks(collapsed)}

        <div className="p-3 border-t border-[var(--border-default)]">
          {!collapsed && user && (
            <div className="px-2 py-2 mb-2 rounded-xl bg-[var(--bg-secondary)]/70">
              <div className="text-xs font-semibold truncate text-[var(--text-primary)]">
                {user.display_name || user.email}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">{user.email}</div>
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => void logout()}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Sign out</span>}
          </Button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-[var(--bg-surface)] border-r border-[var(--border-default)] flex flex-col">
            <div className="h-[68px] px-4 flex items-center justify-between border-b border-[var(--border-default)]">
              <span className="font-display font-bold tracking-tight text-base">IntelliData-AI</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 rounded-lg text-[var(--text-muted)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNavLinks(false)}
            <div className="p-3 border-t border-[var(--border-default)]">
              <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => void logout()}>
                <LogOut className="w-4 h-4" />
                <span>Sign out</span>
              </Button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-[68px] px-4 sm:px-6 border-b border-[var(--border-default)] bg-[var(--bg-surface)] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="md:hidden p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-[var(--text-secondary)] truncate">
              {navItems.find((i) => i.match(currentPath))?.label ?? 'Workspace'}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {activeTaskCount > 0 && (
              <button
                type="button"
                onClick={() => handleNav('/tasks')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent-primary)]/12 text-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/20 transition-colors"
              >
                <Activity className="w-3.5 h-3.5" />
                <span className="tabular-nums">{activeTaskCount} active</span>
              </button>
            )}
            <Button
              variant="outline"
              size="icon"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </Button>
          </div>
        </header>

        {user && !user.email_verified && (
          <div className="px-6 py-2.5 bg-[var(--status-warning)]/12 border-b border-[var(--status-warning)]/25 text-xs text-[var(--text-primary)] flex items-center justify-between gap-3">
            <span>
              Your email address is not yet verified. Some workspace actions are restricted until verification is complete.
            </span>
            <Button variant="secondary" size="sm" onClick={() => handleNav('/verify-email')}>
              Verify Email
            </Button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
