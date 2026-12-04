jest.mock('../src/config/prisma', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  payment: {
    create: jest.fn(),
    updateMany: jest.fn(),
    aggregate: jest.fn(),
  },
  installment: {
    update: jest.fn(),
    updateMany: jest.fn(),
    findUnique: jest.fn(),
  },
}));

const prisma = require('../src/config/prisma');
const PaymentModel = require('../src/models/PaymentModel');

// Default answers for the in-transaction balance check: a rental of R$ 1000
// with nothing paid yet. Individual tests override the queries they exercise.
const mockRentalLock =
  (totalAmount = '1000.00') =>
  (strings, ...values) => {
    const sql = strings.join(' ');
    if (sql.includes('FROM rentals')) {
      return Promise.resolve([{ id: values[0] || 'rental-1', total_amount: totalAmount }]);
    }
    return Promise.resolve([]);
  };

describe('PaymentModel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The interactive transaction callback receives a tx client with the same
    // API surface as the mocked PrismaClient.
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
    prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    prisma.$queryRaw.mockImplementation(mockRentalLock());
  });

  it('creates a payment without installment', async () => {
    prisma.payment.create.mockResolvedValue({ id: 'pay-1' });

    const result = await PaymentModel.create({
      rental_id: 'rental-1',
      user_id: 'user-1',
      amount: 100,
      payment_method: 'pix',
    });

    expect(result.id).toBe('pay-1');
    expect(prisma.payment.create).toHaveBeenCalledTimes(1);
    expect(prisma.payment.create.mock.calls[0][0].data).toMatchObject({
      rental_id: 'rental-1',
      user_id: 'user-1',
      amount: 100,
      payment_method: 'pix',
      type: 'spontaneous',
      installment_id: null,
    });
  });

  it('marks an installment as partially paid when the payment does not cover it', async () => {
    prisma.payment.create.mockResolvedValue({ id: 'pay-1' });
    const installmentRow = {
      id: 'inst-1',
      amount_paid: '40.00',
      value: '100.00',
      status: 'pending',
      paid_at: null,
    };
    prisma.$queryRaw.mockImplementation((strings, ...values) => {
      const sql = strings.join(' ');
      if (sql.includes('FROM rentals')) {
        return Promise.resolve([{ id: values[0], total_amount: '1000.00' }]);
      }
      return Promise.resolve([installmentRow]);
    });

    await PaymentModel.create({
      rental_id: 'rental-1',
      installment_id: 'inst-1',
      user_id: 'user-1',
      amount: 50,
      payment_method: 'pix',
      type: 'installment',
    });

    expect(prisma.installment.update).toHaveBeenCalledWith({
      where: { id: 'inst-1' },
      data: { amount_paid: 90, status: 'partially_paid', paid_at: null },
    });
  });

  it('marks an installment as paid and stamps paid_at when fully covered', async () => {
    prisma.payment.create.mockResolvedValue({ id: 'pay-1' });
    const installmentRow = {
      id: 'inst-1',
      amount_paid: '40.00',
      value: '100.00',
      status: 'pending',
      paid_at: null,
    };
    prisma.$queryRaw.mockImplementation((strings, ...values) => {
      const sql = strings.join(' ');
      if (sql.includes('FROM rentals')) {
        return Promise.resolve([{ id: values[0], total_amount: '1000.00' }]);
      }
      return Promise.resolve([installmentRow]);
    });

    await PaymentModel.create({
      rental_id: 'rental-1',
      installment_id: 'inst-1',
      user_id: 'user-1',
      amount: 60,
      payment_method: 'pix',
      type: 'installment',
    });

    const updateCall = prisma.installment.update.mock.calls[0][0];
    expect(updateCall.where).toEqual({ id: 'inst-1' });
    expect(updateCall.data.amount_paid).toBe(100);
    expect(updateCall.data.status).toBe('paid');
    expect(updateCall.data.paid_at).toBeInstanceOf(Date);
  });

  it('propagates the error when the payment insert fails', async () => {
    prisma.payment.create.mockRejectedValue(new Error('database unavailable'));

    await expect(
      PaymentModel.create({
        rental_id: 'rental-1',
        user_id: 'user-1',
        amount: 100,
        payment_method: 'pix',
      }),
    ).rejects.toThrow('database unavailable');

    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('reverts the old installment and applies the new one when editing a payment', async () => {
    prisma.$queryRaw.mockImplementation((strings, ...values) => {
      const sql = strings.join(' ');
      if (sql.includes('FROM rentals')) {
        return Promise.resolve([{ id: 'rental-1', total_amount: '1000.00' }]);
      }
      const installmentId = values[0];
      if (installmentId === 'inst-old') {
        return Promise.resolve([
          {
            id: 'inst-old',
            amount_paid: '100.00',
            value: '100.00',
            status: 'paid',
            paid_at: new Date('2026-01-01T00:00:00.000Z'),
          },
        ]);
      }
      return Promise.resolve([
        {
          id: 'inst-new',
          amount_paid: '0.00',
          value: '100.00',
          status: 'pending',
          paid_at: null,
        },
      ]);
    });

    const oldPayment = {
      id: 'pay-1',
      rental_id: 'rental-1',
      installment_id: 'inst-old',
      amount: '50.00',
    };
    await PaymentModel.update('pay-1', { amount: 80, installment_id: 'inst-new' }, oldPayment);

    expect(prisma.installment.update).toHaveBeenCalledTimes(2);
    expect(prisma.installment.update.mock.calls[0][0]).toEqual({
      where: { id: 'inst-old' },
      data: { amount_paid: 50, status: 'partially_paid', paid_at: null },
    });
    expect(prisma.installment.update.mock.calls[1][0]).toEqual({
      where: { id: 'inst-new' },
      data: { amount_paid: 80, status: 'partially_paid', paid_at: null },
    });

    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: { amount: 80, installment_id: 'inst-new' },
    });
  });

  it('reverts the linked installment when cancelling a payment', async () => {
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          id: 'pay-1',
          installment_id: 'inst-1',
          amount: '40.00',
          status: 'confirmed',
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'inst-1',
          amount_paid: '40.00',
          value: '100.00',
          status: 'partially_paid',
          paid_at: null,
        },
      ]);

    await expect(PaymentModel.cancel('pay-1', 'user-1', 'duplicado')).resolves.toBe(true);

    expect(prisma.installment.update).toHaveBeenCalledWith({
      where: { id: 'inst-1' },
      data: { amount_paid: 0, status: 'pending', paid_at: null },
    });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: expect.objectContaining({
        status: 'cancelled',
        cancelled_by: 'user-1',
        cancellation_reason: 'duplicado',
      }),
    });
  });

  it('rejects cancelling an already cancelled payment', async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 'pay-1', status: 'cancelled' }]);

    await expect(PaymentModel.cancel('pay-1', 'user-1', 'duplicado')).rejects.toThrow(
      'PAYMENT_ALREADY_CANCELLED',
    );
  });

  it('returns null when cancelling a missing payment', async () => {
    prisma.$queryRaw.mockResolvedValue([]);

    await expect(PaymentModel.cancel('missing', 'user-1', 'teste')).resolves.toBeNull();
  });

  it('rejects a payment that exceeds the locked remaining balance', async () => {
    // R$ 1000 rental with R$ 950 already paid: a R$ 100 payment must not pass
    prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: '950.00' } });

    await expect(
      PaymentModel.create({
        rental_id: 'rental-1',
        user_id: 'user-1',
        amount: 100,
        payment_method: 'pix',
      }),
    ).rejects.toThrow('BALANCE_EXCEEDED:50.00');

    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it('rejects the edit when the new amount exceeds the locked remaining balance', async () => {
    // R$ 1000 rental, R$ 950 paid by other payments: raising to R$ 100 must fail
    prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: '950.00' } });
    const oldPayment = {
      id: 'pay-1',
      rental_id: 'rental-1',
      installment_id: null,
      amount: '50.00',
    };

    await expect(PaymentModel.update('pay-1', { amount: 100 }, oldPayment)).rejects.toThrow(
      'BALANCE_EXCEEDED:50.00',
    );

    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it('sums confirmed payments for a rental', async () => {
    prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: '123.45' } });

    await expect(PaymentModel.getTotalPaidByRentalId('rental-1')).resolves.toBe(123.45);

    expect(prisma.payment.aggregate).toHaveBeenCalledWith({
      _sum: { amount: true },
      where: { rental_id: 'rental-1', status: { not: 'cancelled' } },
    });
  });
});
