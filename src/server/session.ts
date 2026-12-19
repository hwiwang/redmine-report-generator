import crypto from 'node:crypto';
import type { Request } from 'express';
import { ManagerAuthContext, RedmineAuth, RedmineMetadata } from '../redmine/types.js';

export const SESSION_COOKIE_NAME = 'rrs_session';

export interface CachedMetadataEntry {
  data: RedmineMetadata;
  expiresAt: number;
}

export interface UserSession {
  id: string;
  redmineUrl: string;
  auth: RedmineAuth;
  companyName?: string;
  projectTitle?: string;
  authContext: ManagerAuthContext;
  authorizedAttachmentIds: Set<number>;
  metadataCache?: CachedMetadataEntry;
  metadataInFlight?: Promise<RedmineMetadata>;
  createdAt: number;
  lastAccessAt: number;
}

export interface CreateSessionInput {
  redmineUrl: string;
  auth: RedmineAuth;
  companyName?: string;
  projectTitle?: string;
  authContext: ManagerAuthContext;
}

export class SessionStore {
  private readonly sessions = new Map<string, UserSession>();
  public readonly ttlMs: number;
  public readonly maxSessions: number;
  private readonly sweepTimer: ReturnType<typeof setInterval>;

  constructor(ttlMs?: number, maxSessions?: number) {
    const envHours = Number(process.env.SESSION_TTL_HOURS || 8);
    const defaultMs = (Number.isFinite(envHours) && envHours > 0 ? envHours : 8) * 3600 * 1000;
    this.ttlMs = ttlMs && ttlMs > 0 ? ttlMs : defaultMs;

    const envMax = Number(process.env.MAX_SESSIONS || 1000);
    const defaultMax = Number.isFinite(envMax) && envMax > 0 ? Math.floor(envMax) : 1000;
    this.maxSessions = maxSessions && maxSessions > 0 ? Math.floor(maxSessions) : defaultMax;

    this.sweepTimer = setInterval(() => this.sweep(), Math.min(this.ttlMs, 15 * 60 * 1000));
    this.sweepTimer.unref();
  }

  public size(): number {
    return this.sessions.size;
  }

  public create(input: CreateSessionInput): UserSession {
    if (this.sessions.size >= this.maxSessions) {
      this.sweep();
    }
    while (this.sessions.size >= this.maxSessions) {
      let oldestId: string | null = null;
      let oldestAccess = Infinity;
      for (const [sid, sess] of this.sessions.entries()) {
        if (sess.lastAccessAt < oldestAccess) {
          oldestAccess = sess.lastAccessAt;
          oldestId = sid;
        }
      }
      if (!oldestId) break;
      this.sessions.delete(oldestId);
    }

    const id = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const session: UserSession = {
      id,
      redmineUrl: input.redmineUrl,
      auth: input.auth,
      companyName: input.companyName,
      projectTitle: input.projectTitle,
      authContext: input.authContext,
      authorizedAttachmentIds: new Set<number>(),
      createdAt: now,
      lastAccessAt: now,
    };
    this.sessions.set(id, session);
    return session;
  }

  public get(id?: string): UserSession | null {
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    const now = Date.now();
    if (now - session.lastAccessAt > this.ttlMs) {
      this.sessions.delete(id);
      return null;
    }
    session.lastAccessAt = now;
    return session;
  }

  public delete(id?: string): void {
    if (!id) return;
    this.sessions.delete(id);
  }

  public sweep(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.lastAccessAt > this.ttlMs) {
        this.sessions.delete(id);
      }
    }
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (String(process.env.FORCE_SECURE_COOKIE || '').trim().toLowerCase() === 'true') {
    return true;
  }
  if (req.secure) return true;
  const proto = req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return proto === 'https';
}

export function buildSessionCookie(req: Request, sessionId: string, maxAgeSec: number): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.max(1, Math.floor(maxAgeSec))}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(req: Request): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
