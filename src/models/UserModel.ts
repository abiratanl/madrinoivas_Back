import type { Prisma, UserRole } from '@prisma/client';

import prisma from '../config/prisma';

const PUBLIC_USER_SELECT = {
  id: true,
  store_id: true,
  name: true,
  email: true,
  role: true,
  is_active: true,
  created_at: true,
} satisfies Prisma.UserSelect;

interface UserInput {
  name: string;
  email: string;
  password: string;
  role?: string;
  store_id?: string | null;
  is_active?: boolean | number;
  must_change_password?: boolean | number;
}

interface UserUpdateInput {
  name?: string;
  role?: string;
  store_id?: string | null;
  is_active?: boolean | number;
}

class UserModel {
  /**
   * Find a user by their Email.
   */
  static async findByEmail(email: string) {
    return prisma.user.findUnique({ where: { email } });
  }

  /**
   * Find a user by their UUID.
   */
  static async findById(id: string) {
    return prisma.user.findUnique({ where: { id }, select: PUBLIC_USER_SELECT });
  }

  /**
   * Creates a new user.
   */
  static async create(userData: UserInput) {
    const { name, email, password, role, store_id } = userData;

    const isActive = userData.is_active !== undefined ? Boolean(userData.is_active) : true;
    const mustChangePassword =
      userData.must_change_password !== undefined ? Boolean(userData.must_change_password) : true;

    // Logic for store_id: If it doesn't come, set it to NULL (for Admins/Clients)
    const storeIdValue = store_id || null;

    const created = await prisma.user.create({
      data: {
        store_id: storeIdValue,
        name,
        email,
        password,
        role: (role || 'attendant') as UserRole,
        is_active: isActive,
        must_change_password: mustChangePassword,
      },
    });

    return {
      id: created.id,
      store_id: storeIdValue,
      name,
      email,
      role: role || 'attendant',
      is_active: isActive,
      must_change_password: mustChangePassword,
    };
  }

  /**
   * Update user details.
   */
  static async update(id: string, data: UserUpdateInput): Promise<boolean> {
    const fields: Prisma.UserUncheckedUpdateManyInput = {};

    if (data.name) fields.name = data.name;
    if (data.role) fields.role = data.role as UserRole;
    // Allows you to explicitly pass null to remove from the store.
    if (data.store_id !== undefined) fields.store_id = data.store_id;
    if (data.is_active !== undefined) fields.is_active = Boolean(data.is_active);

    if (Object.keys(fields).length === 0) return false;

    const result = await prisma.user.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }

  /**
   * Soft Delete a user.
   */
  static async softDelete(id: string): Promise<boolean> {
    const result = await prisma.user.updateMany({
      where: { id },
      data: { deleted_at: new Date(), is_active: false },
    });
    return result.count > 0;
  }

  /**
   * Get all active users.
   */
  static async findAll() {
    return prisma.user.findMany({
      where: { deleted_at: null },
      select: PUBLIC_USER_SELECT,
    });
  }

  // Find a user by the hashed reset token and check expiration
  static async findByResetToken(hashedToken: string) {
    return prisma.user.findFirst({
      where: {
        password_reset_token: hashedToken,
        password_reset_expires: { gt: new Date() },
      },
    });
  }

  // Update password and clear the reset token
  static async updatePasswordAfterReset(userId: string, newPasswordHash: string): Promise<void> {
    await prisma.user.updateMany({
      where: { id: userId },
      data: {
        password: newPasswordHash,
        password_reset_token: null,
        password_reset_expires: null,
        must_change_password: false,
      },
    });
  }
}

export = UserModel;
