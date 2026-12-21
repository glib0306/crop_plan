import { useRouter } from 'next/router';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setCsrf } from './api';

export interface Profile {
  id: number; username: string; full_name: string; organization_id: number | null; organization_name?: string;
  roles: string[]; is_super_admin: number; preferred_units?: 'metric' | 'imperial';
  email?: string | null; preferred_language?: string | null; must_change_password?: boolean;
}

interface Ctx {
  user: Profile | null; permissions: Set<string>; loading: boolean;
  can: (p: string) => boolean; login: (u: string, p: string) => Promise<void>; logout: () => Promise<void>;
  units: 'metric' | 'imperial'; setUnits: (u: 'metric' | 'imperial') => void;
  reload: () => Promise<void>;
}

const AuthContext = createContext<Ctx>(null as any);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  const [permissions, setPermissions] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [units, setUnitsState] = useState<'metric' | 'imperial'>('metric');
  const router = useRouter();

  const load = useCallback(async () => {
    try {
      const p = await api<Profile & { csrfToken: string }>('/auth/profile');
      setCsrf(p.csrfToken);
      const perms = await api<{ permissions: string[]; super_admin: boolean }>('/auth/permissions');
      setUser(p);
      setPermissions(new Set(perms.super_admin ? ['*'] : perms.permissions));
      if (p.preferred_units) setUnitsState(p.preferred_units);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (router.pathname !== '/login') load(); else setLoading(false); }, [load, router.pathname]);

  // an administrator-issued password must be replaced before anything else (the API enforces it too)
  useEffect(() => {
    if (user && user.must_change_password && router.pathname !== '/profile' && router.pathname !== '/login') router.replace('/profile');
  }, [user, router]);

  /** Unit preference is saved to the user's profile so it follows them to other computers. */
  const setUnits = (u: 'metric' | 'imperial') => {
    setUnitsState(u);
    if (user && !user.must_change_password) api('/auth/profile', { method: 'PUT', body: { preferred_units: u } }).catch(() => undefined);
  };

  const login = async (username: string, password: string) => {
    const r = await api<{ csrfToken: string }>('/auth/login', { body: { username, password } });
    setCsrf(r.csrfToken);
    await load();
  };
  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } finally { setCsrf(null); setUser(null); router.push('/login'); }
  };
  const can = (p: string) => permissions.has('*') || permissions.has(p);
  return <AuthContext.Provider value={{ user, permissions, loading, can, login, logout, units, setUnits, reload: load }}>{children}</AuthContext.Provider>;
}
