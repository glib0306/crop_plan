/**
 * WebSocket channel (/ws) for job status and live notifications.
 * Authenticated with the same session cookie as the REST API; messages are
 * delivered only to sockets of the job's organisation.
 */
import * as http from 'http';
import * as WebSocket from 'ws';
import { config } from '../config';
import { db } from '../db';
import { sha256 } from '../middleware/auth';

interface Client { ws: WebSocket; orgId: number | null; superAdmin: boolean }
const clients = new Set<Client>();

function cookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function attachWebSocket(server: http.Server) {
  const wss = new WebSocket.Server({ noServer: true });
  server.on('upgrade', async (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/ws')) return socket.destroy();
    try {
      const token = cookie(req.headers.cookie, config.session.cookieName);
      const rows = token && /^[a-f0-9]{64}$/.test(token) ? await db.query<any[]>(
        `SELECT u.organization_id, u.is_super_admin FROM user_sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP() AND u.is_active = 1`, [sha256(token)]) : [];
      if (!rows.length) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
      wss.handleUpgrade(req, socket as any, head, (ws) => {
        const c: Client = { ws, orgId: rows[0].organization_id, superAdmin: !!rows[0].is_super_admin };
        clients.add(c);
        ws.on('close', () => clients.delete(c));
        ws.send(JSON.stringify({ type: 'hello' }));
      });
    } catch {
      socket.destroy();
    }
  });
  // Keep-alive so idle proxies do not drop connections.
  const t = setInterval(() => clients.forEach((c) => c.ws.readyState === WebSocket.OPEN && c.ws.ping()), 30000);
  server.on('close', () => clearInterval(t));
}

export function broadcast(orgId: number | null, message: any) {
  const data = JSON.stringify(message);
  clients.forEach((c) => {
    if (c.ws.readyState === WebSocket.OPEN && (c.superAdmin || c.orgId === orgId)) c.ws.send(data);
  });
}
