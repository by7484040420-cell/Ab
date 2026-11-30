import { Request, Response, NextFunction } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { upsertUserRecord } from '../db/repository.ts';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'business_owner';
}

export interface AuthRequest extends Request {
  authUser?: AuthUser;
  decodedToken?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email || '';
    const displayName = decoded.name || email.split('@')[0] || 'User';

    const dbUser = await upsertUserRecord(decoded.uid, email, displayName);

    req.decodedToken = decoded;
    req.authUser = {
      uid: dbUser.uid,
      email: dbUser.email,
      displayName: dbUser.displayName,
      role: (dbUser.role === 'admin' ? 'admin' : 'business_owner'),
    };
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.authUser || req.authUser.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Platform administrator access required' });
  }
  next();
};
