/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { apiRequest } from './lib/api';
import type { TaskRecord } from './types/api';
import { AppShell } from './components/layout/AppShell';
import { EmptyState, Skeleton } from './components/ui/Feedback';
import { Card } from './components/ui/Card';
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from './pages/auth/AuthPages';
import {
  ConnectionDetailsPage,
  ConnectionsListPage,
  NewConnectionPage,
  SchemaExplorerPage,
} from './pages/connections/ConnectionsPages';
import {
  DatasetDetailsPage,
  DatasetsListPage,
  UploadDatasetPage,
} from './pages/datasets/DatasetsPages';
import { ChatWorkspacePage, ChatsListPage } from './pages/chats/ChatsPages';
import { AdminPage } from './pages/admin/AdminPage';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { TaskDetailsPage, TasksListPage } from './pages/tasks/TasksPages';

function getCurrentUrlState(): { pathname: string; search: string } {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

function AppRouter() {
  const { user, loading } = useAuth();
  const [urlState, setUrlState] = useState(getCurrentUrlState);
  const [activeTaskCount, setActiveTaskCount] = useState(0);

  const navigate = useCallback((target: string) => {
    const url = new URL(target, window.location.origin);
    const next = { pathname: url.pathname, search: url.search };
    window.history.pushState({}, '', `${url.pathname}${url.search}`);
    setUrlState(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const handlePop = () => {
      setUrlState(getCurrentUrlState());
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  // Poll active task count for AppShell header indicator
  useEffect(() => {
    if (!user?.email_verified) {
      setActiveTaskCount(0);
      return;
    }

    let active = true;
    const checkActive = async () => {
      try {
        const res = await apiRequest<{ items: TaskRecord[] }>('/v1/tasks?limit=25');
        if (!active) return;
        const count = res.items.filter((t) =>
          ['queued', 'running', 'awaiting_clarification', 'awaiting_confirmation'].includes(t.status)
        ).length;
        setActiveTaskCount(count);
      } catch {
        // Ignore transient polling failures
      }
    };

    void checkActive();
    const timer = setInterval(() => {
      void checkActive();
    }, 10000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user?.id, user?.email_verified, urlState.pathname]);

  const { pathname, search } = urlState;
  const searchParams = new URLSearchParams(search);
  const tokenParam = searchParams.get('token');

  const isAuthPage =
    pathname === '/login' ||
    pathname === '/register' ||
    pathname === '/verify-email' ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password';

  // Redirect unauthenticated users away from protected routes
  useEffect(() => {
    if (!loading && !user && !isAuthPage) {
      navigate('/login');
    }
  }, [loading, user, isAuthPage, navigate]);

  // Redirect signed-in users off pure login/register screens
  useEffect(() => {
    if (!loading && user && (pathname === '/login' || pathname === '/register')) {
      navigate('/');
    }
  }, [loading, user, pathname, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-app)] p-6">
        <Card className="w-full max-w-md p-6 space-y-3">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-20 w-full" />
        </Card>
      </div>
    );
  }

  if (pathname === '/login') {
    return <LoginPage onNavigate={navigate} />;
  }
  if (pathname === '/register') {
    return <RegisterPage onNavigate={navigate} />;
  }
  if (pathname === '/verify-email') {
    return <VerifyEmailPage token={tokenParam} onNavigate={navigate} />;
  }
  if (pathname === '/forgot-password') {
    return <ForgotPasswordPage onNavigate={navigate} />;
  }
  if (pathname === '/reset-password') {
    return <ResetPasswordPage token={tokenParam} onNavigate={navigate} />;
  }

  if (!user) {
    return null;
  }

  const renderWorkspaceContent = () => {
    if (pathname === '/' || pathname === '') {
      return <DashboardPage onNavigate={navigate} />;
    }
    if (pathname === '/chats') {
      return <ChatsListPage onNavigate={navigate} />;
    }
    const chatMatch = pathname.match(/^\/chats\/([^/]+)$/);
    if (chatMatch) {
      return <ChatWorkspacePage chatId={chatMatch[1]} onNavigate={navigate} />;
    }

    if (pathname === '/connections') {
      return <ConnectionsListPage onNavigate={navigate} />;
    }
    if (pathname === '/connections/new') {
      return <NewConnectionPage onNavigate={navigate} />;
    }
    const schemaMatch = pathname.match(/^\/connections\/([^/]+)\/schema$/);
    if (schemaMatch) {
      return <SchemaExplorerPage connectionId={schemaMatch[1]} onNavigate={navigate} />;
    }
    const connMatch = pathname.match(/^\/connections\/([^/]+)$/);
    if (connMatch) {
      return <ConnectionDetailsPage connectionId={connMatch[1]} onNavigate={navigate} />;
    }

    if (pathname === '/datasets') {
      return <DatasetsListPage onNavigate={navigate} />;
    }
    if (pathname === '/datasets/upload') {
      return <UploadDatasetPage onNavigate={navigate} />;
    }
    const dsMatch = pathname.match(/^\/datasets\/([^/]+)$/);
    if (dsMatch) {
      return <DatasetDetailsPage datasetId={dsMatch[1]} onNavigate={navigate} />;
    }

    if (pathname === '/tasks') {
      return <TasksListPage onSelectTask={(id) => navigate(`/tasks/${id}`)} />;
    }
    const taskMatch = pathname.match(/^\/tasks\/([^/]+)$/);
    if (taskMatch) {
      return (
        <TaskDetailsPage
          taskId={taskMatch[1]}
          onBack={() => navigate('/tasks')}
          onOpenChat={(cid) => navigate(`/chats/${cid}`)}
        />
      );
    }

    if (pathname === '/settings') {
      return <SettingsPage />;
    }

    if (pathname === '/admin') {
      if (user.role !== 'admin') {
        return (
          <EmptyState
            icon={Shield}
            title="Administrator access required"
            description="Only workspace administrators can access platform settings and audit controls."
          />
        );
      }
      return <AdminPage />;
    }

    return <DashboardPage onNavigate={navigate} />;
  };

  return (
    <AppShell currentPath={pathname} onNavigate={navigate} activeTaskCount={activeTaskCount}>
      {renderWorkspaceContent()}
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
