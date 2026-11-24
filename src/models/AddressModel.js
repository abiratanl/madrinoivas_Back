const prisma = require('../config/prisma');

class AddressModel {
  static async findByStoreId(storeId) {
    return prisma.address.findMany({
      where: { store_id: storeId },
      orderBy: { is_default: 'desc' },
    });
  }

  static async findByCustomerId(customerId) {
    return prisma.address.findMany({
      where: { customer_id: customerId },
      orderBy: { is_default: 'desc' },
    });
  }

  static async findById(id) {
    return prisma.address.findUnique({ where: { id } });
  }

  static async create(addressData, tx = null) {
    const client = tx || prisma;
    const {
      customer_id = null,
      store_id = null,
      type = 'commercial',
      label = 'Principal',
      zip_code,
      street,
      number,
      complement = null,
      neighborhood = null,
      city,
      state,
      is_default = true,
    } = addressData;

    return client.address.create({
      data: {
        customer_id,
        store_id,
        type,
        label,
        zip_code,
        street,
        number,
        complement,
        neighborhood,
        city,
        state,
        is_default: Boolean(is_default),
      },
    });
  }

  static async update(id, data, tx = null) {
    const client = tx || prisma;
    const fields = {};

    if (data.type !== undefined) fields.type = data.type;
    if (data.label !== undefined) fields.label = data.label;
    if (data.zip_code !== undefined) fields.zip_code = data.zip_code;
    if (data.street !== undefined) fields.street = data.street;
    if (data.number !== undefined) fields.number = data.number;
    if (data.complement !== undefined) fields.complement = data.complement;
    if (data.neighborhood !== undefined) fields.neighborhood = data.neighborhood;
    if (data.city !== undefined) fields.city = data.city;
    if (data.state !== undefined) fields.state = data.state;
    if (data.is_default !== undefined) fields.is_default = Boolean(data.is_default);

    if (Object.keys(fields).length === 0) return false;

    await client.address.updateMany({ where: { id }, data: fields });
    return true;
  }

  static async deleteByStoreId(storeId, tx = null) {
    const client = tx || prisma;
    await client.address.deleteMany({ where: { store_id: storeId } });
    return true;
  }

  static async deleteByCustomerId(customerId, tx = null) {
    const client = tx || prisma;
    await client.address.deleteMany({ where: { customer_id: customerId } });
    return true;
  }

  static formatAddress(addr) {
    if (!addr) return null;
    return `${addr.street || ''}, ${addr.number || ''}${addr.complement ? ' ' + addr.complement : ''}${addr.neighborhood ? ' - ' + addr.neighborhood : ''}, ${addr.city || ''} - ${addr.state || ''}${addr.zip_code ? ' ' + addr.zip_code : ''}`.replace(
      /^, |, $/g,
      '',
    );
  }
}

module.exports = AddressModel;
