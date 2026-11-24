const prisma = require('../config/prisma');
const AddressModel = require('./AddressModel');

const STORE_SELECT = {
  id: true,
  name: true,
  cnpj: true,
  owner_name: true,
  owner_cpf: true,
  owner_signature: true,
  is_active: true,
  created_at: true,
  updated_at: true,
};

// Rebuilds the flat "store + default address" row shape returned by the old MySQL JOIN
const flattenStoreRow = (store) => {
  const defaultAddress = store.addresses && store.addresses[0] ? store.addresses[0] : null;
  const row = {
    ...store,
    address_id: defaultAddress ? defaultAddress.id : null,
    street: defaultAddress ? defaultAddress.street : null,
    number: defaultAddress ? defaultAddress.number : null,
    complement: defaultAddress ? defaultAddress.complement : null,
    neighborhood: defaultAddress ? defaultAddress.neighborhood : null,
    city: defaultAddress ? defaultAddress.city : null,
    state: defaultAddress ? defaultAddress.state : null,
    zip_code: defaultAddress ? defaultAddress.zip_code : null,
    type: defaultAddress ? defaultAddress.type : null,
    label: defaultAddress ? defaultAddress.label : null,
    is_default: defaultAddress ? defaultAddress.is_default : null,
  };
  delete row.addresses;
  return row;
};

class Store {
  static async findAll(showInactive = false) {
    const stores = await prisma.store.findMany({
      select: {
        ...STORE_SELECT,
        addresses: {
          where: { is_default: true },
          orderBy: { is_default: 'desc' },
          take: 1,
        },
      },
      where: showInactive ? {} : { is_active: true },
      orderBy: { name: 'asc' },
    });

    const rows = stores.map(flattenStoreRow);
    const contactsByStore = await Store._findContactsByStoreIds(rows.map((row) => row.id));

    return rows.map((row) => ({
      ...row,
      address: row.address_id ? AddressModel.formatAddress(row) : null,
      addresses: row.address_id ? [{ ...row }] : [],
      contacts: contactsByStore[row.id] || [],
    }));
  }

  static async findById(id) {
    const store = await prisma.store.findUnique({ where: { id }, select: STORE_SELECT });
    if (!store) return null;

    const addressRows = await prisma.address.findMany({
      where: { store_id: id },
      orderBy: { is_default: 'desc' },
    });

    const contactRows = await prisma.contact.findMany({
      where: { store_id: id },
      orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    });

    const primaryAddress = addressRows[0];

    return {
      ...store,
      address: primaryAddress ? AddressModel.formatAddress(primaryAddress) : null,
      addresses: addressRows,
      contacts: contactRows,
    };
  }

  static async create(storeData) {
    const { name, cnpj, owner_name, owner_cpf, owner_signature, addresses, contacts } = storeData;

    const id = await prisma.$transaction(async (tx) => {
      const store = await tx.store.create({
        data: {
          name,
          cnpj: cnpj || null,
          owner_name: owner_name || null,
          owner_cpf: owner_cpf || null,
          owner_signature: owner_signature || null,
          is_active: true,
        },
      });

      if (addresses && addresses.length > 0) {
        for (const addr of addresses) {
          await AddressModel.create({ ...addr, store_id: store.id }, tx);
        }
      }

      if (contacts && contacts.length > 0) {
        for (const ct of contacts) {
          await tx.contact.create({
            data: {
              store_id: store.id,
              type: ct.type,
              value: ct.value,
              is_primary: Boolean(ct.is_primary),
            },
          });
        }
      }

      return store.id;
    });

    return Store.findById(id);
  }

  static async update(id, data) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.store.findUnique({ where: { id }, select: { id: true } });
      if (!existing) return false;

      const updatableFields = [
        'name',
        'cnpj',
        'owner_name',
        'owner_cpf',
        'owner_signature',
        'is_active',
      ];
      const fields = {};

      for (const field of updatableFields) {
        if (data[field] !== undefined) {
          fields[field] = field === 'is_active' ? Boolean(data[field]) : data[field];
        }
      }

      if (Object.keys(fields).length > 0) {
        await tx.store.update({ where: { id }, data: fields });
      }

      // Sync addresses only when the array is provided (delete-all + re-insert)
      if (Array.isArray(data.addresses)) {
        await AddressModel.deleteByStoreId(id, tx);
        for (const addr of data.addresses) {
          await AddressModel.create({ ...addr, store_id: id }, tx);
        }
      }

      // Sync contacts only when the array is provided (delete-all + re-insert)
      if (Array.isArray(data.contacts)) {
        await tx.contact.deleteMany({ where: { store_id: id } });
        for (const ct of data.contacts) {
          await tx.contact.create({
            data: {
              store_id: id,
              type: ct.type,
              value: ct.value,
              is_primary: Boolean(ct.is_primary),
            },
          });
        }
      }

      return true;
    });
  }

  static async toggleActive(id) {
    const affected = await prisma.$executeRaw`
      UPDATE stores SET is_active = NOT is_active, updated_at = NOW() WHERE id = ${id}
    `;
    return affected > 0;
  }

  // Fetch active stores available as transfer destinations (all but the given one)
  static async findAllForTransfer(excludeStoreId) {
    const stores = await prisma.store.findMany({
      select: {
        id: true,
        name: true,
        cnpj: true,
        is_active: true,
        created_at: true,
        updated_at: true,
        addresses: {
          where: { is_default: true },
          orderBy: { is_default: 'desc' },
          take: 1,
        },
      },
      where: { is_active: true, id: { not: excludeStoreId } },
      orderBy: { name: 'asc' },
    });

    return stores.map(flattenStoreRow).map((row) => ({
      ...row,
      address: row.address_id ? AddressModel.formatAddress(row) : null,
      addresses: row.address_id ? [{ ...row }] : [],
    }));
  }

  // Group contacts by store id for the given set of stores
  static async _findContactsByStoreIds(storeIds) {
    if (!storeIds || storeIds.length === 0) return {};

    const rows = await prisma.contact.findMany({
      where: { store_id: { in: storeIds } },
      orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    });

    return rows.reduce((acc, contact) => {
      if (!acc[contact.store_id]) acc[contact.store_id] = [];
      acc[contact.store_id].push(contact);
      return acc;
    }, {});
  }
}

module.exports = Store;
