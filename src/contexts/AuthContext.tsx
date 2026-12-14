import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, attemptTokenRefresh, setAccessToken } from '../lib/api';
import { logOut as firebaseSignOut } from '../lib/firebase';
import type { UserProfile } from '../types/api';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<UserProfile>;
  loginWithFirebaseToken: (idToken: string) => Promise<UserProfile>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setUserDirect: (user: UserProfile | null, token?: string | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiRequest<{ user: UserProfile }>('/v1/me');
      setUser(data.user);
    } catch {
      setUser(null);
      setAccessToken(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = await attemptTokenRefresh();
        if (token && active) {
          const data = await apiRequest<{ user: UserProfile }>('/v1/me');
          if (active) setUser(data.user);
        }
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const login = async (email: string, password: string): Promise<UserProfile> => {
    const res = await apiRequest<{ access_token: string; user: UserProfile }>('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      skipAuthRefresh: true,
    });
    setAccessToken(res.access_token);
    setUser(res.user);
    return res.user;
  };

  const loginWithFirebaseToken = async (idToken: string): Promise<UserProfile> => {
    const res = await apiRequest<{ access_token: string; user: UserProfile }>('/v1/auth/firebase', {
      method: 'POST',
      body: JSON.stringify({ id_token: idToken }),
      skipAuthRefresh: true,
    });
    setAccessToken(res.access_token);
    setUser(res.user);
    return res.user;
  };

  const logout = async () => {
    try {
      await apiRequest<void>('/v1/auth/logout', { method: 'POST', skipAuthRefresh: true });
    } catch {
      // Ignore network errors on logout
    } finally {
      await firebaseSignOut().catch(() => {});
      setAccessToken(null);
      setUser(null);
    }
  };

  const setUserDirect = (nextUser: UserProfile | null, token?: string | null) => {
    if (token !== undefined) setAccessToken(token);
    setUser(nextUser);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, login, loginWithFirebaseToken, logout, refreshUser, setUserDirect }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
