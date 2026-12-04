import type { $Enums } from '@prisma/client';

/** Canonical roles as stored in the database (Prisma `UserRole` enum). */
export type Role = $Enums.UserRole;

/** Legacy Portuguese aliases still accepted by the RBAC middleware. */
export type RoleAlias = 'proprietario' | 'gerente_local' | 'atendente' | 'cliente';

export type AnyRole = Role | RoleAlias;

/** Authenticated user decoded from the JWT payload (see authController.signToken). */
export interface AuthUser {
  id: string;
  email: string;
  role: AnyRole;
  storeId?: string | null;
  /** Legacy snake_case store reference kept for backward compatibility. */
  store_id?: string | null;
  /** Optional token scope (e.g. 'password_change' for restricted tokens). */
  scope?: string;
  iat?: number;
  exp?: number;
}

/** Store filter attached to the request by the `requireStoreScope` middleware. */
export interface StoreScope {
  isGlobal: boolean;
  storeId: string | null;
}
