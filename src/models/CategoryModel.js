const prisma = require('../config/prisma');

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

  static async findById(id) {
    return prisma.category.findUnique({ where: { id } });
  }

  static async create(data) {
    const { name, description, parent_id } = data;

    // If parent_id is an empty string or undefined, store NULL (root)
    const parentIdValue = parent_id ? parent_id : null;

    const created = await prisma.category.create({
      data: { parent_id: parentIdValue, name, description },
    });

    return { id: created.id, parent_id: parentIdValue, name, description };
  }

  static async update(id, data) {
    const fields = {};

    if (data.name !== undefined) fields.name = data.name;
    if (data.description !== undefined) fields.description = data.description;
    // Allows you to move a category to another parent or make it the root (null).
    if (data.parent_id !== undefined) fields.parent_id = data.parent_id ? data.parent_id : null;

    if (Object.keys(fields).length === 0) return false;

    const result = await prisma.category.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }

  static async delete(id) {
    // ON DELETE SET NULL makes children become root when a parent is removed.
    const result = await prisma.category.deleteMany({ where: { id } });
    return result.count > 0;
  }
}

module.exports = CategoryModel;
