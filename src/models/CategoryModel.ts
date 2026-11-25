import type { Category, Prisma } from '@prisma/client';

import prisma from '../config/prisma';

interface CategoryInput {
  name: string;
  description?: string | null;
  parent_id?: string | null;
}

type CategoryUpdateInput = Partial<CategoryInput>;

class CategoryModel {
  /**
   * List all categories.
   * Tip: The frontend can use this flat list to visually assemble the tree.
   */
  static async findAll() {
    const rows = await prisma.category.findMany({
      select: {
        id: true,
        parent_id: true,
        name: true,
        description: true,
        created_at: true,
        parent: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    });

    return rows.map(({ parent, ...row }) => ({
      ...row,
      parent_name: parent ? parent.name : null,
    }));
  }

  static async findById(id: string): Promise<Category | null> {
    return prisma.category.findUnique({ where: { id } });
  }

  static async create(data: CategoryInput) {
    const { name, description, parent_id } = data;

    // If parent_id is an empty string or undefined, store NULL (root)
    const parentIdValue = parent_id ? parent_id : null;

    const created = await prisma.category.create({
      data: { parent_id: parentIdValue, name, description: description ?? null },
    });

    return { id: created.id, parent_id: parentIdValue, name, description };
  }

  static async update(id: string, data: CategoryUpdateInput): Promise<boolean> {
    const fields: Prisma.CategoryUncheckedUpdateManyInput = {};

    if (data.name !== undefined) fields.name = data.name;
    if (data.description !== undefined) fields.description = data.description;
    // Allows you to move a category to another parent or make it the root (null).
    if (data.parent_id !== undefined) fields.parent_id = data.parent_id ? data.parent_id : null;

    if (Object.keys(fields).length === 0) return false;

    const result = await prisma.category.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }

  static async delete(id: string): Promise<boolean> {
    // ON DELETE SET NULL makes children become root when a parent is removed.
    const result = await prisma.category.deleteMany({ where: { id } });
    return result.count > 0;
  }
}

export = CategoryModel;
