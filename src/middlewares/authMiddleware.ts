import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

import type { AuthUser, Role } from '../types/auth.types';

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
 * Middleware to protect routes.
 * Verifies the JWT token from the 'Authorization' header.
 */
export const protect = (req: Request, res: Response, next: NextFunction): void => {
  // 1. Get token from header
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer') ? authHeader.split(' ')[1] : undefined;

  // 2. Check if token exists
  if (!token) {
    res.status(401).json({
      status: 'error',
      message: 'Você não está logado! Por favor faça log in.',
    });
    return;
  }

  // 3. Verify token
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({
      status: 'error',
      message: 'Configuração de autenticação ausente no servidor.',
    });
    return;
  }

  try {
    const decoded = jwt.verify(token, secret) as AuthUser;

    // 4. Attach user info to the request object
    req.user = decoded;

    next();
  } catch {
    res.status(401).json({
      status: 'error',
      message: 'Senha ou Email inválido, por favor tente novamente.',
    });
  }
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
