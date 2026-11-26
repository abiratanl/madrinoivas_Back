import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

import prisma from '../config/prisma';
import type { AuthUser, Role } from '../types/auth.types';

/** Scope of the restricted token issued when the user must change password. */
export const PASSWORD_CHANGE_SCOPE = 'password_change';

/**
 * Role aliases: supports both English (admin, owner, attendant, customer)
 * and Portuguese (proprietario, gerente_local, atendente, cliente) role names.
 */
const ROLE_ALIASES: Record<string, string[]> = {
  admin: ['admin'],
  owner: ['owner', 'proprietario'],
  local_manager: ['local_manager', 'gerente_local'],
  attendant: ['attendant', 'atendente'],
  customer: ['customer', 'cliente'],
};

/**
 * Verifies the Bearer token and revalidates the account against the database:
 * deactivated or deleted users lose access immediately, and role/store are
 * synced to their current database values instead of the (stale) token claims.
 * Returns the authenticated user, or null after writing the error response.
 */
const verifyAndLoadUser = async (req: Request, res: Response): Promise<AuthUser | null> => {
  // 1. Get token from header
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer') ? authHeader.split(' ')[1] : undefined;

  if (!token) {
    res.status(401).json({
      status: 'error',
      message: 'Você não está logado! Por favor faça log in.',
    });
    return null;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({
      status: 'error',
      message: 'Configuração de autenticação ausente no servidor.',
    });
    return null;
  }

  let decoded: AuthUser;
  try {
    decoded = jwt.verify(token, secret) as AuthUser;
  } catch {
    res.status(401).json({
      status: 'error',
      message: 'Token inválido ou expirado, por favor faça login novamente.',
    });
    return null;
  }

  // 2. Revalidate the account on every request
  const dbUser = await prisma.user.findUnique({
    where: { id: decoded.id },
    select: {
      id: true,
      email: true,
      role: true,
      store_id: true,
      is_active: true,
      deleted_at: true,
    },
  });

  if (!dbUser || dbUser.deleted_at !== null) {
    res.status(401).json({
      status: 'error',
      message: 'Sessão inválida. Por favor faça login novamente.',
    });
    return null;
  }

  if (dbUser.is_active === false) {
    res.status(403).json({
      status: 'error',
      message: 'Sua conta está inativa. Contate o administrador.',
    });
    return null;
  }

  return {
    id: dbUser.id,
    email: dbUser.email,
    role: dbUser.role,
    storeId: dbUser.store_id,
    scope: decoded.scope,
  };
};

/**
 * Middleware to protect routes.
 * Verifies the JWT token from the 'Authorization' header and rejects tokens
 * restricted to the password-change flow.
 */
export const protect = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const user = await verifyAndLoadUser(req, res);
  if (!user) return;

  if (user.scope === PASSWORD_CHANGE_SCOPE) {
    res.status(403).json({
      status: 'error',
      message: 'Token restrito à troca de senha. Altere sua senha para continuar.',
    });
    return;
  }

  req.user = user;
  next();
};

/**
 * Variant of 'protect' for the change-password route: accepts both full
 * tokens and tokens restricted to the password-change flow.
 */
export const protectAllowingPasswordChange = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const user = await verifyAndLoadUser(req, res);
  if (!user) return;

  req.user = user;
  next();
};

/**
 * Middleware to restrict access based on user roles (RBAC).
 * Checks the user's role (and its aliases) against the allowed roles.
 */
export const restrictTo = (
  ...roles: Role[]
): ((req: Request, res: Response, next: NextFunction) => void) => {
  return (req, res, next) => {
    // req.user is set in the 'protect' middleware
    const userRole = req.user?.role;

    // Check if user's role matches any of the allowed roles (considering aliases)
    const hasPermission =
      userRole !== undefined &&
      roles.some((allowedRole) => {
        const aliases = ROLE_ALIASES[allowedRole] ?? [allowedRole];
        return aliases.includes(userRole);
      });

    if (!hasPermission) {
      res.status(403).json({
        status: 'error',
        message: 'Você não tem permissão para efetuar esta operação!',
      });
      return;
    }
    next();
  };
};
