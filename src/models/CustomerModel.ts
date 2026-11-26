import type { AddressType, ContactType, Prisma } from '@prisma/client';

import prisma from '../config/prisma';

// Prisma date fields require a full ISO-8601 value; normalize date-only
// strings ('YYYY-MM-DD') to a Date pinned at UTC midnight.
const toDateOnly = (value: Date | string | null | undefined): Date | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  const s = String(value).trim();
  if (s === '') return null;
  return new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
};

interface CustomerFilters {
  search?: string;
  includeInactives?: boolean;
  store_id?: string;
}

interface CustomerAddressInput {
  type?: string;
  label?: string;
  zip_code: string;
  street: string;
  number: string;
  complement?: string | null;
  neighborhood?: string | null;
  city: string;
  state: string;
  is_default?: boolean | number | null;
}

interface CustomerContactInput {
  type: string;
  value: string;
  is_primary?: boolean | number | null;
}

interface CustomerInput {
  store_id?: string | null;
  name: string;
  rg?: string | null;
  cpf?: string | null;
  birth_date?: Date | string | null;
  measurements?: Prisma.InputJsonValue;
  notes?: string | null;
  addresses?: CustomerAddressInput[];
  contacts?: CustomerContactInput[];
}

interface CustomerUpdateInput {
  store_id?: string | null;
  name?: string;
  rg?: string | null;
  cpf?: string | null;
  birth_date?: Date | string | null;
  measurements?: Prisma.InputJsonValue;
  notes?: string | null;
  is_active?: boolean | number;
  addresses?: CustomerAddressInput[];
  contacts?: CustomerContactInput[];
}

class CustomerModel {
  static async findAll(filters: CustomerFilters = {}) {
    const where: Prisma.CustomerWhereInput = { deleted_at: null };

    if (filters.search) {
      // mode: 'insensitive' preserves the case-insensitive behavior of the old MySQL collation
      where.OR = [
        { name: { contains: filters.search, mode: 'insensitive' } },
        { cpf: { contains: filters.search, mode: 'insensitive' } },
      ];
    }
    if (!filters.includeInactives) {
      where.is_active = true;
    }
    if (filters.store_id) {
      where.store_id = filters.store_id;
    }

    const customers = await prisma.customer.findMany({
      select: {
        id: true,
        store_id: true,
        name: true,
        rg: true,
        cpf: true,
        birth_date: true,
        is_active: true,
      },
      where,
      orderBy: { name: 'asc' },
      take: 50,
    });

    const ids = customers.map((c) => c.id);

    const contacts = ids.length
      ? await prisma.contact.findMany({
          where: { customer_id: { in: ids }, type: { in: ['whatsapp', 'mobile'] } },
          orderBy: { is_primary: 'desc' },
        })
      : [];

    const addresses = ids.length
      ? await prisma.address.findMany({
          where: { customer_id: { in: ids } },
          orderBy: { is_default: 'desc' },
          select: { customer_id: true, city: true },
        })
      : [];

    const phoneByCustomer: Record<string, string> = {};
    for (const contact of contacts) {
      if (contact.customer_id && !phoneByCustomer[contact.customer_id]) {
        phoneByCustomer[contact.customer_id] = contact.value;
      }
    }
    const cityByCustomer: Record<string, string> = {};
    for (const address of addresses) {
      if (address.customer_id && !cityByCustomer[address.customer_id]) {
        cityByCustomer[address.customer_id] = address.city;
      }
    }

    return customers.map((customer) => ({
      ...customer,
      main_phone: phoneByCustomer[customer.id] || null,
      city: cityByCustomer[customer.id] || null,
    }));
  }

  static async findById(id: string) {
    const customer = await prisma.customer.findUnique({ where: { id } });
    if (!customer) return null;

    const addressRows = await prisma.address.findMany({ where: { customer_id: id } });
    const contactRows = await prisma.contact.findMany({ where: { customer_id: id } });

    return {
      ...customer,
      addresses: addressRows,
      contacts: contactRows,
    };
  }

  static async findByCpf(cpf: string | null | undefined) {
    if (!cpf) return null;
    return prisma.customer.findUnique({ where: { cpf } });
  }

  static async findByRg(rg: string | null | undefined) {
    if (!rg) return null;
    return prisma.customer.findUnique({ where: { rg } });
  }

  static async create(data: CustomerInput) {
    const { store_id, name, rg, cpf, birth_date, measurements, notes, addresses, contacts } = data;

    const customerId = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          store_id: store_id || null,
          name,
          rg: rg?.trim() === '' ? null : rg,
          cpf: cpf?.trim() === '' ? null : cpf,
          birth_date: toDateOnly(birth_date),
          measurements: measurements || {},
          notes: notes || null,
        },
      });

      if (addresses && addresses.length > 0) {
        for (const addr of addresses) {
          await tx.address.create({
            data: {
              customer_id: customer.id,
              store_id: store_id || null,
              type: (addr.type || 'residential') as AddressType,
              label: addr.label || 'Principal',
              zip_code: addr.zip_code,
              street: addr.street,
              number: addr.number,
              complement: addr.complement || null,
              neighborhood: addr.neighborhood || null,
              city: addr.city,
              state: addr.state,
              is_default: Boolean(addr.is_default),
            },
          });
        }
      }

      if (contacts && contacts.length > 0) {
        for (const ct of contacts) {
          await tx.contact.create({
            data: {
              customer_id: customer.id,
              store_id: store_id || null,
              type: ct.type as ContactType,
              value: ct.value,
              is_primary: Boolean(ct.is_primary),
            },
          });
        }
      }

      return customer.id;
    });

    return { id: customerId, ...data };
  }

  /**
   * Soft Delete a customer.
   */
  static async softDelete(id: string): Promise<boolean> {
    const result = await prisma.customer.updateMany({
      where: { id },
      data: { deleted_at: new Date(), is_active: false },
    });
    return result.count > 0;
  }

  /**
   * Hard Delete a customer (Permanent removal).
   * Linked tables rely on ON DELETE CASCADE.
   */
  static async hardDelete(id: string): Promise<boolean> {
    const result = await prisma.customer.deleteMany({ where: { id } });
    return result.count > 0;
  }

  static async update(id: string, data: CustomerUpdateInput): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findUnique({ where: { id }, select: { store_id: true } });
      const customerStoreId =
        data.store_id !== undefined ? data.store_id : existing?.store_id || null;

      const fields: Prisma.CustomerUncheckedUpdateManyInput = {};

      if (data.store_id !== undefined) fields.store_id = data.store_id || null;
      if (data.name !== undefined) fields.name = data.name;
      if (data.rg !== undefined) fields.rg = data.rg?.trim() === '' ? null : data.rg;
      if (data.cpf !== undefined) fields.cpf = data.cpf?.trim() === '' ? null : data.cpf;
      if (data.birth_date !== undefined) fields.birth_date = toDateOnly(data.birth_date);
      if (data.measurements !== undefined) fields.measurements = data.measurements || {};
      if (data.notes !== undefined) fields.notes = data.notes?.trim() === '' ? null : data.notes;
      if (data.is_active !== undefined) fields.is_active = Boolean(data.is_active);

      if (Object.keys(fields).length > 0) {
        await tx.customer.updateMany({ where: { id }, data: fields });
      }

      if (data.addresses) {
        await tx.address.deleteMany({ where: { customer_id: id } });
        for (const addr of data.addresses) {
          await tx.address.create({
            data: {
              customer_id: id,
              store_id: customerStoreId,
              type: (addr.type || 'residential') as AddressType,
              label: addr.label || 'Principal',
              zip_code: addr.zip_code,
              street: addr.street,
              number: addr.number,
              complement: addr.complement || null,
              neighborhood: addr.neighborhood || null,
              city: addr.city,
              state: addr.state,
              is_default: Boolean(addr.is_default),
            },
          });
        }
      }

      if (data.contacts) {
        await tx.contact.deleteMany({ where: { customer_id: id } });
        for (const ct of data.contacts) {
          await tx.contact.create({
            data: {
              customer_id: id,
              store_id: customerStoreId,
              type: ct.type as ContactType,
              value: ct.value,
              is_primary: Boolean(ct.is_primary),
            },
          });
        }
      }

      return true;
    });
  }
}

export = CustomerModel;
