jest.mock('../src/config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  rental: {
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  rentalItem: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    deleteMany: jest.fn(),
  },
  product: {
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
  installment: {
    create: jest.fn(),
    update: jest.fn(),
    findMany: jest.fn(),
    deleteMany: jest.fn(),
  },
}));

const prisma = require('../src/config/prisma');
const RentalModel = require('../src/models/RentalModel');

const penaltyCreates = () =>
  prisma.installment.create.mock.calls.filter(([args]) => args.data.type === 'penalty');

describe('RentalModel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The interactive transaction callback receives a tx client with the same
    // API surface as the mocked PrismaClient.
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('createTransaction', () => {
    it('creates the rental, reserves products and splits installments', async () => {
      prisma.rental.create.mockResolvedValue({ id: 'rental-1' });
      prisma.rentalItem.findFirst.mockResolvedValue(null);

      const result = await RentalModel.createTransaction({
        store_id: 'store-A',
        customer_id: 'customer-1',
        user_id: 'user-1',
        start_date: '2026-11-01',
        end_date_scheduled: '2026-11-05',
        status: 'reserved',
        discount: 20,
        penalty_fee: 10,
        items: [
          { product_id: 'prod-1', unit_price: 100, quantity: 1 },
          { product_id: 'prod-2', unit_price: 50, quantity: 2 },
        ],
        installments_config: { count: 3, first_due_date: '2026-11-10' },
      });

      expect(result.total_amount).toBe(190);

      const rentalData = prisma.rental.create.mock.calls[0][0].data;
      expect(rentalData.total_amount).toBe(190);
      expect(rentalData.discount).toBe(20);
      expect(rentalData.penalty_fee).toBe(10);

      const productUpdates = prisma.product.updateMany.mock.calls;
      expect(productUpdates).toHaveLength(2);
      expect(productUpdates[0][0]).toEqual({
        where: { id: 'prod-1' },
        data: { status: 'reserved' },
      });
      expect(productUpdates[1][0]).toEqual({
        where: { id: 'prod-2' },
        data: { status: 'reserved' },
      });

      const installments = prisma.installment.create.mock.calls;
      expect(installments).toHaveLength(3);
      const totalInstallments = installments.reduce((sum, [args]) => sum + args.data.value, 0);
      expect(totalInstallments).toBeCloseTo(190, 5);
      expect(installments[0][0].data.number).toBe(1);
      expect(installments[1][0].data.number).toBe(2);
      expect(installments[2][0].data.number).toBe(3);
      expect(installments[0][0].data.total_installments).toBe(3);
    });

    it('does not reserve products or create installments for a budget', async () => {
      prisma.rental.create.mockResolvedValue({ id: 'rental-1' });

      await RentalModel.createTransaction({
        store_id: 'store-A',
        customer_id: 'customer-1',
        user_id: 'user-1',
        start_date: '2026-11-01',
        end_date_scheduled: '2026-11-05',
        status: 'budget',
        items: [{ product_id: 'prod-1', unit_price: 100, quantity: 1 }],
        installments_config: { count: 3, first_due_date: '2026-11-10' },
      });

      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(prisma.installment.create).not.toHaveBeenCalled();
      expect(prisma.rentalItem.findFirst).not.toHaveBeenCalled();
    });

    it('throws when a product is already reserved in the period', async () => {
      prisma.rental.create.mockResolvedValue({ id: 'rental-1' });
      prisma.rentalItem.findFirst.mockResolvedValue({
        rental: {
          status: 'reserved',
          start_date: '2026-11-01',
          end_date_scheduled: '2026-11-05',
        },
      });
      prisma.product.findUnique.mockResolvedValue({ name: 'Vestido Azul', code: 'VEST-1' });

      await expect(
        RentalModel.createTransaction({
          store_id: 'store-A',
          customer_id: 'customer-1',
          user_id: 'user-1',
          start_date: '2026-11-02',
          end_date_scheduled: '2026-11-04',
          status: 'reserved',
          items: [{ product_id: 'prod-1', unit_price: 100, quantity: 1 }],
        }),
      ).rejects.toThrow(/já está reservado\/retirado/);
    });

    it('throws when the installment count is invalid', async () => {
      prisma.rental.create.mockResolvedValue({ id: 'rental-1' });
      prisma.rentalItem.findFirst.mockResolvedValue(null);

      await expect(
        RentalModel.createTransaction({
          store_id: 'store-A',
          customer_id: 'customer-1',
          user_id: 'user-1',
          start_date: '2026-11-01',
          end_date_scheduled: '2026-11-05',
          status: 'reserved',
          items: [{ product_id: 'prod-1', unit_price: 100, quantity: 1 }],
          installments_config: { count: -1 },
        }),
      ).rejects.toThrow(/Número de parcelas/);
    });
  });

  describe('pickUp', () => {
    it('marks the rental as picked up and moves its products to rented', async () => {
      prisma.rental.updateMany.mockResolvedValue({ count: 1 });
      prisma.rentalItem.findMany.mockResolvedValue([
        { product_id: 'prod-1' },
        { product_id: 'prod-2' },
      ]);

      await expect(RentalModel.pickUp('rental-1')).resolves.toBe(true);

      expect(prisma.rental.updateMany).toHaveBeenCalledWith({
        where: { id: 'rental-1', status: { in: ['reserved', 'budget'] } },
        data: { status: 'picked_up' },
      });
      expect(prisma.product.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['prod-1', 'prod-2'] } },
        data: { status: 'rented' },
      });
    });

    it('throws when the rental status does not allow pickup', async () => {
      prisma.rental.updateMany.mockResolvedValue({ count: 0 });

      await expect(RentalModel.pickUp('rental-1')).rejects.toThrow(/status não permite retirada/);

      expect(prisma.product.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('updateRental', () => {
    it('rebalances pending installments and syncs the penalty installment', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            id: 'rental-1',
            status: 'reserved',
            start_date: '2026-11-01',
            end_date_scheduled: '2026-11-05',
            total_amount: '200.00',
            discount: '0.00',
            penalty_fee: '0.00',
          },
        ])
        .mockResolvedValueOnce([{ total: '200.00' }]);
      prisma.installment.findMany
        .mockResolvedValueOnce([
          { id: 'inst-1', value: '100.00' },
          { id: 'inst-2', value: '100.00' },
        ])
        .mockResolvedValueOnce([]);

      await RentalModel.updateRental('rental-1', {
        discount: 20,
        notes: 'Ajuste',
        end_date_scheduled: '2026-11-06',
        status: 'reserved',
        penalty_fee: 30,
      });

      const rentalUpdate = prisma.rental.update.mock.calls[0][0];
      expect(rentalUpdate.where).toEqual({ id: 'rental-1' });
      expect(rentalUpdate.data).toMatchObject({
        discount: 20,
        notes: 'Ajuste',
        total_amount: 210,
        penalty_fee: 30,
        status: 'reserved',
      });
      expect(rentalUpdate.data.end_date_scheduled).toBeInstanceOf(Date);

      const installmentUpdates = prisma.installment.update.mock.calls;
      expect(installmentUpdates[0][0]).toEqual({ where: { id: 'inst-1' }, data: { value: 90 } });
      expect(installmentUpdates[1][0]).toEqual({ where: { id: 'inst-2' }, data: { value: 90 } });

      const penaltyCreate = penaltyCreates()[0];
      expect(penaltyCreate[0].data.value).toBe(30);
    });
  });

  describe('extendRental', () => {
    it('extends the end date and distributes the extra amount across pending installments', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'rental-1',
          status: 'picked_up',
          start_date: '2026-11-01',
          end_date_scheduled: '2026-11-05',
          total_amount: '200.00',
        },
      ]);
      prisma.installment.findMany.mockResolvedValue([
        { id: 'inst-1', value: '100.00' },
        { id: 'inst-2', value: '100.00' },
      ]);

      await RentalModel.extendRental('rental-1', '2026-11-10', 100);

      const rentalUpdate = prisma.rental.update.mock.calls[0][0];
      expect(rentalUpdate.where).toEqual({ id: 'rental-1' });
      expect(rentalUpdate.data.end_date_scheduled).toBeInstanceOf(Date);
      expect(rentalUpdate.data.total_amount).toEqual({ increment: 100 });

      const installmentUpdates = prisma.installment.update.mock.calls;
      expect(installmentUpdates[0][0]).toEqual({ where: { id: 'inst-1' }, data: { value: 150 } });
      expect(installmentUpdates[1][0]).toEqual({ where: { id: 'inst-2' }, data: { value: 150 } });
    });

    it('rejects extending a rental that was already returned', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'rental-1',
          status: 'returned',
          start_date: '2026-11-01',
          end_date_scheduled: '2026-11-05',
          total_amount: '200.00',
        },
      ]);

      await expect(RentalModel.extendRental('rental-1', '2026-11-10', 100)).rejects.toThrow(
        /Não é possível prorrogar/,
      );

      expect(prisma.rental.update).not.toHaveBeenCalled();
    });
  });

  describe('returnRental', () => {
    it('calculates the late penalty, sends products to maintenance and creates the penalty installment', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-10T12:00:00.000Z'));

      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            id: 'rental-1',
            status: 'picked_up',
            start_date: '2026-11-01T00:00:00.000Z',
            end_date_scheduled: '2026-11-08T00:00:00.000Z',
            total_amount: '200.00',
            discount: '20.00',
            penalty_fee: '0.00',
          },
        ])
        .mockResolvedValueOnce([{ total: '200.00' }]);
      prisma.rentalItem.findMany.mockResolvedValue([
        { product_id: 'prod-1' },
        { product_id: 'prod-2' },
      ]);
      prisma.installment.findMany.mockResolvedValue([]);

      const result = await RentalModel.returnRental('rental-1');

      expect(result.penaltyFee).toBeCloseTo(8.5714, 4);

      const productUpdates = prisma.product.updateMany.mock.calls;
      expect(productUpdates).toHaveLength(2);
      expect(productUpdates[0][0].data.status).toBe('maintenance');

      const rentalUpdate = prisma.rental.update.mock.calls[0][0];
      expect(rentalUpdate.data.penalty_fee).toBeCloseTo(8.5714, 4);
      expect(rentalUpdate.data.total_amount).toBeCloseTo(188.5714, 4);
      expect(rentalUpdate.data.status).toBe('returned');

      const penaltyCreate = penaltyCreates()[0];
      expect(penaltyCreate[0].data.value).toBeCloseTo(8.5714, 4);
    });

    it('makes products available immediately and updates an existing penalty installment', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            id: 'rental-1',
            status: 'picked_up',
            start_date: '2026-11-01',
            end_date_scheduled: '2026-11-20',
            total_amount: '200.00',
            discount: '0.00',
            penalty_fee: '0.00',
          },
        ])
        .mockResolvedValueOnce([{ total: '200.00' }]);
      prisma.rentalItem.findMany.mockResolvedValue([{ product_id: 'prod-1' }]);
      prisma.installment.findMany.mockResolvedValue([{ id: 'penalty-1' }]);

      const result = await RentalModel.returnRental('rental-1', 25, true);

      expect(result.penaltyFee).toBe(25);

      expect(prisma.product.updateMany).toHaveBeenCalledWith({
        where: { id: 'prod-1' },
        data: { status: 'available' },
      });

      expect(prisma.installment.update).toHaveBeenCalledWith({
        where: { id: 'penalty-1' },
        data: { value: 25 },
      });
      expect(prisma.installment.create).not.toHaveBeenCalled();
    });

    it('throws when the rental is already returned or cancelled', async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      await expect(RentalModel.returnRental('rental-1')).rejects.toThrow(
        /já finalizado\/cancelado/,
      );

      expect(prisma.rental.update).not.toHaveBeenCalled();
    });
  });

  describe('cancelRental and deleteRental', () => {
    it('cancels the rental and releases its products', async () => {
      prisma.rentalItem.findMany.mockResolvedValue([
        { product_id: 'prod-1' },
        { product_id: 'prod-2' },
      ]);

      await expect(RentalModel.cancelRental('rental-1')).resolves.toBe(true);

      const productUpdates = prisma.product.updateMany.mock.calls;
      expect(productUpdates).toHaveLength(2);
      expect(productUpdates[0][0]).toEqual({
        where: { id: 'prod-1' },
        data: { status: 'available' },
      });

      expect(prisma.rental.updateMany).toHaveBeenCalledWith({
        where: { id: 'rental-1' },
        data: { status: 'cancelled' },
      });
    });

    it('deletes a cancelled rental and its related records', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'rental-1', status: 'cancelled' }]);

      await expect(RentalModel.deleteRental('rental-1')).resolves.toBe(true);

      expect(prisma.rentalItem.deleteMany).toHaveBeenCalledWith({
        where: { rental_id: 'rental-1' },
      });
      expect(prisma.installment.deleteMany).toHaveBeenCalledWith({
        where: { rental_id: 'rental-1' },
      });
      expect(prisma.rental.deleteMany).toHaveBeenCalledWith({ where: { id: 'rental-1' } });
    });

    it('does not delete a rental that is not cancelled', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'rental-1', status: 'reserved' }]);

      await expect(RentalModel.deleteRental('rental-1')).rejects.toThrow(/Apenas itens cancelados/);

      expect(prisma.rental.deleteMany).not.toHaveBeenCalled();
    });
  });
});
