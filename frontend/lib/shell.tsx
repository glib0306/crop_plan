/** Shared shell state: system status (status bar, server pill), pending AI reviews (bell) and the farm picked in the top bar. */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';
import { useAuth } from './auth';

export interface SystemStatus {
  api: { status: string; version: string | null };
  database: { status: string; version?: string | null };
  ai: { status: string; python?: string | null };
  last_backup: string | null;
  checked_at: string;
}

interface ShellCtx {
  status: SystemStatus | null; reachable: boolean; pendingAi: number | null;
  farms: any[]; farmId: number | null; setFarmId: (id: number | null) => void; refresh: () => void;
}

const Ctx = createContext<ShellCtx>({ status: null, reachable: true, pendingAi: null, farms: [], farmId: null, setFarmId: () => undefined, refresh: () => undefined });
export const useShell = () => useContext(Ctx);

const FARM_KEY = 'clis.farm';
const readFarm = () => { try { const v = window.localStorage.getItem(FARM_KEY); return v ? Number(v) : null; } catch (e) { return null; } };

export function ShellProvider({ children }: { children: React.ReactNode }) {
  const { user, permissions } = useAuth();
  const allowed = useCallback((p: string) => permissions.has('*') || permissions.has(p), [permissions]);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [reachable, setReachable] = useState(true);
  const [pendingAi, setPendingAi] = useState<number | null>(null);
  const [farms, setFarms] = useState<any[]>([]);
  const [farmId, setFarmIdState] = useState<number | null>(null);

  const poll = useCallback(() => {
    api<SystemStatus>('/system/status').then((s) => { setStatus(s); setReachable(true); }).catch(() => setReachable(false));
    if (allowed('ai.view')) api<any[]>('/ai/recommendations?status=pending').then((r) => setPendingAi(Array.isArray(r) ? r.length : null)).catch(() => setPendingAi(null));
  }, [allowed]);

  useEffect(() => {
    if (!user) return undefined;
    poll();
    const t = setInterval(poll, 60000);
    return () => clearInterval(t);
  }, [user, poll]);

  useEffect(() => {
    if (!user || !allowed('farms.view')) return;
    api<any[]>('/farms?limit=500').then((list) => {
      setFarms(list);
      const saved = readFarm();
      setFarmIdState(saved && list.some((f) => f.id === saved) ? saved : list.length ? list[0].id : null);
    }).catch(() => setFarms([]));
  }, [user, allowed]);

  const setFarmId = (id: number | null) => {
    setFarmIdState(id);
    try { if (id) window.localStorage.setItem(FARM_KEY, String(id)); else window.localStorage.removeItem(FARM_KEY); } catch (e) { /* storage unavailable */ }
  };

  return <Ctx.Provider value={{ status, reachable, pendingAi, farms, farmId, setFarmId, refresh: poll }}>{children}</Ctx.Provider>;
}
