import type { Request, Response, NextFunction } from 'express';
import { db } from '../lib/supabase.js';
import { HttpError } from '../lib/http.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: { id: string; email?: string };
    }
  }
}

/** Verifies the Supabase access token sent by the dashboard. */
export async function requireUser(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new HttpError(401, 'Missing access token');
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) throw new HttpError(401, 'Invalid or expired session');
    req.user = { id: data.user.id, email: data.user.email ?? undefined };
    next();
  } catch (e) {
    next(e);
  }
}

export async function assertWorkspaceMember(userId: string, workspaceId: string, roles?: string[]) {
  const { data } = await db
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!data) throw new HttpError(404, 'Workspace not found');
  if (roles && !roles.includes(data.role)) throw new HttpError(403, 'Insufficient permissions');
  return data.role as string;
}

/** Loads a bot and confirms the user belongs to its workspace. */
export async function getBotForUser<T = Record<string, unknown>>(userId: string, botId: string, columns = '*') {
  const { data: bot } = await db.from('bots').select(`workspace_id, ${columns}`).eq('id', botId).maybeSingle();
  if (!bot) throw new HttpError(404, 'Chatbot not found');
  await assertWorkspaceMember(userId, (bot as any).workspace_id);
  return bot as unknown as T & { workspace_id: string };
}
