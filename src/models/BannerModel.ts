import type { BannerButtonVariant, BannerOverlayPosition, Prisma } from '@prisma/client';

import prisma from '../config/prisma';

interface BannerFilters {
  store_id?: string;
  is_active?: boolean | number | string;
}

interface BannerInput {
  store_id: string;
  title?: string | null;
  subtitle?: string | null;
  image_url: string;
  mobile_image_url?: string | null;
  link_url?: string | null;
  collection_id?: string | null;
  button_text?: string | null;
  button_variant?: string;
  overlay_position?: string;
  overlay_bg_color?: string | null;
  text_color?: string;
  position?: number;
  is_active?: boolean | number;
  start_at?: Date | string | null;
  end_at?: Date | string | null;
  target_blank?: boolean | number;
}

type BannerUpdateInput = Partial<Omit<BannerInput, 'store_id'>>;

class BannerModel {
  static async findAll(filters: BannerFilters = {}) {
    const now = new Date();

    const where: Prisma.BannerWhereInput = {
      AND: [
        { OR: [{ start_at: null }, { start_at: { lte: now } }] },
        { OR: [{ end_at: null }, { end_at: { gte: now } }] },
      ],
    };

    if (filters.store_id) where.store_id = filters.store_id;
    if (filters.is_active !== undefined) where.is_active = Boolean(filters.is_active);

    const rows = await prisma.banner.findMany({
      where,
      include: { collection: { select: { name: true, slug: true } } },
      orderBy: [{ position: 'asc' }, { created_at: 'desc' }],
    });

    return rows.map(({ collection, ...row }) => ({
      ...row,
      collection_name: collection ? collection.name : null,
      collection_slug: collection ? collection.slug : null,
    }));
  }

  static async findById(id: string) {
    const row = await prisma.banner.findUnique({
      where: { id },
      include: {
        collection: { select: { name: true, slug: true } },
        store: { select: { name: true } },
      },
    });
    if (!row) return null;

    const { collection, store, ...banner } = row;
    return {
      ...banner,
      collection_name: collection ? collection.name : null,
      collection_slug: collection ? collection.slug : null,
      store_name: store.name,
    };
  }

  static async create(data: BannerInput): Promise<string> {
    const {
      store_id,
      title,
      subtitle,
      image_url,
      mobile_image_url,
      link_url,
      collection_id,
      button_text,
      button_variant,
      overlay_position,
      overlay_bg_color,
      text_color,
      position,
      is_active,
      start_at,
      end_at,
      target_blank,
    } = data;

    const created = await prisma.banner.create({
      data: {
        store_id,
        title: title || null,
        subtitle: subtitle || null,
        image_url,
        mobile_image_url: mobile_image_url || null,
        link_url: link_url || null,
        collection_id: collection_id || null,
        button_text: button_text || null,
        button_variant: (button_variant || 'primary') as BannerButtonVariant,
        overlay_position: (overlay_position || 'center') as BannerOverlayPosition,
        overlay_bg_color: overlay_bg_color || null,
        text_color: text_color || '#FFFFFF',
        position: position || 0,
        is_active: is_active !== undefined ? Boolean(is_active) : true,
        start_at: start_at || null,
        end_at: end_at || null,
        target_blank: Boolean(target_blank),
      },
    });

    return created.id;
  }

  static async update(id: string, data: BannerUpdateInput): Promise<boolean> {
    const fields: Prisma.BannerUpdateManyMutationInput = {};

    const allowedFields = [
      'title',
      'subtitle',
      'image_url',
      'mobile_image_url',
      'link_url',
      'collection_id',
      'button_text',
      'button_variant',
      'overlay_position',
      'overlay_bg_color',
      'text_color',
      'position',
      'is_active',
      'start_at',
      'end_at',
      'target_blank',
    ] as const;

    for (const field of allowedFields) {
      const value = data[field];
      if (value !== undefined) {
        if (field === 'is_active' || field === 'target_blank') {
          fields[field] = Boolean(value);
        } else {
          (fields as Record<string, unknown>)[field] = value;
        }
      }
    }

    if (Object.keys(fields).length === 0) return false;

    const result = await prisma.banner.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }

  static async delete(id: string): Promise<boolean> {
    const result = await prisma.banner.deleteMany({ where: { id } });
    return result.count > 0;
  }
}

export = BannerModel;
