import crypto from 'node:crypto';
import type express from 'express';
import { claimAdminCredentials, getAdminCredentials } from './db.ts';

const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const envSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return EPHEMERAL_SIGNING_KEY;
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getAdminAuthStatus(): {
  envManaged: boolean;
  needsBootstrap: boolean;
  configuredUsernameHint?: string;
} {
  const envUser = process.env.ADMIN_USERNAME?.trim();
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envUser && envPass) {
    return { envManaged: true, needsBootstrap: false };
  }
  const dbCreds = getAdminCredentials();
  if (dbCreds) {
    return { envManaged: false, needsBootstrap: false };
  }
  return { envManaged: false, needsBootstrap: true };
}

export function bootstrapAdminAccount(username: string, password: string): { ok: boolean; error?: string } {
  const status = getAdminAuthStatus();
  if (status.envManaged || !status.needsBootstrap) {
    return { ok: false, error: 'Admin hisobi allaqachon sozlangan.' };
  }
  const cleanUser = username.trim();
  if (cleanUser.length < 3 || cleanUser.length > 60) {
    return { ok: false, error: 'Login kamida 3 ta belgidan iborat bo‘lishi kerak.' };
  }
  if (password.length < 6 || password.length > 128) {
    return { ok: false, error: 'Parol kamida 6 ta belgidan iborat bo‘lishi kerak.' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(password, salt);
  const claimed = claimAdminCredentials(cleanUser, passwordHash, salt);
  if (!claimed) {
    return { ok: false, error: 'Admin hisobi allaqachon yaratilgan.' };
  }
  return { ok: true };
}

export function verifyAdminLogin(username: string, password: string): boolean {
  const cleanUser = username.trim();
  const envUser = process.env.ADMIN_USERNAME?.trim();
  const envPass = process.env.ADMIN_PASSWORD?.trim();

  if (envUser && envPass) {
    return safeEqualString(cleanUser, envUser) && safeEqualString(password, envPass);
  }

  const dbCreds = getAdminCredentials();
  if (!dbCreds) return false;
  if (!safeEqualString(cleanUser, dbCreds.username)) return false;

  const candidateHash = hashPassword(password, dbCreds.salt);
  return safeEqualString(candidateHash, dbCreds.password_hash);
}

export function issueAdminToken(username: string): string {
  const payload = {
    sub: username,
    role: 'admin',
    iat: Date.now(),
    exp: Date.now() + 12 * 3600_000, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminToken(token: string): { username: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  if (!safeEqualString(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      sub?: string;
      role?: string;
      exp?: number;
    };
    if (parsed.role !== 'admin' || !parsed.sub || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return { username: parsed.sub };
  } catch {
    return null;
  }
}

export function requireAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Admin avtorizatsiyasi talab qilinadi.' });
    return;
  }
  const token = auth.slice('Bearer '.length).trim();
  const verified = verifyAdminToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Sessiya muddati tugagan yoki token noto‘g‘ri.' });
    return;
  }
  (req as express.Request & { adminUser?: string }).adminUser = verified.username;
  next();
}
