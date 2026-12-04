const request = require('supertest');
const app = require('../src/app');
const TransferModel = require('../src/models/TransferModel');
const ProductModel = require('../src/models/ProductModel');

// MOCKS
jest.mock('../src/models/TransferModel');
jest.mock('../src/models/ProductModel');
jest.mock('../src/middlewares/authMiddleware', () => ({
  protect: (req, res, next) => {
    // Simulando attendant da Loja DESTINO (store-B)
    req.user = { id: 'user-2', role: 'attendant', storeId: 'store-B' };
    next();
  },
  protectAllowingPasswordChange: (req, res, next) => next(),
  restrictTo:
    (..._roles) =>
    (req, res, next) =>
      next(),
}));

describe('Product Transfer Flow (Logistics)', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  // --- CENÁRIO 1: SOLICITAR TRANSFERÊNCIA ---
  it('POST /api/transfers/request › Should start transfer successfully', async () => {
    // 1. Mock do Produto: Está na Loja B (loja do atendente) e disponível
    ProductModel.findById.mockResolvedValue({
      id: 'prod-1',
      store_id: 'store-B',
      status: 'available',
      name: 'Terno Slim',
    });

    // 2. Mock da operação atômica (status do produto + registro da transferência)
    TransferModel.requestTransfer.mockResolvedValue({ id: 'transf-1', status: 'active' });

    // 3. Atendente da Loja B envia o produto da própria loja para a Loja A
    const res = await request(app).post('/api/transfers/request').send({
      product_id: 'prod-1',
      to_store_id: 'store-A',
    });

    expect(res.statusCode).toBe(201);
    expect(res.body.message).toMatch(/trânsito/i);

    // VERIFICAÇÃO CRITICA:
    // A operação atômica marca o produto como 'transferring' e cria o registro
    expect(TransferModel.requestTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: 'prod-1',
        from_store_id: 'store-B',
        to_store_id: 'store-A',
      }),
      ['available'],
    );
  });

  it('POST /api/transfers/request › Should fail if product is already in the same store', async () => {
    ProductModel.findById.mockResolvedValue({
      id: 'prod-2',
      store_id: 'store-B', // Já está na loja B
      status: 'available',
    });

    const res = await request(app).post('/api/transfers/request').send({
      product_id: 'prod-2',
      to_store_id: 'store-B',
    });

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/já se encontra/i);
  });

  // --- CENÁRIO 2: RECEBER PRODUTO ---
  it('POST /api/transfers/receive › Should complete transfer and move product to new store', async () => {
    // 1. Mock da Transferência: Está em trânsito para a Loja B
    TransferModel.findById.mockResolvedValue({
      id: 'transf-1',
      product_id: 'prod-1',
      to_store_id: 'store-B', // Destino bate com o usuário logado (store-B)
      status: 'active',
    });

    TransferModel.completeTransfer.mockResolvedValue(undefined);

    const res = await request(app).post('/api/transfers/receive').send({
      transfer_id: 'transf-1',
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.message).toMatch(/sucesso/i);

    // VERIFICAÇÃO FINAL: a finalização atômica move o produto para a loja de
    // destino e conclui a transferência dentro de uma única transação
    expect(TransferModel.completeTransfer).toHaveBeenCalledWith('transf-1', 'user-2');
  });

  it('POST /api/transfers/request › Should fail when the product became unavailable concurrently', async () => {
    ProductModel.findById.mockResolvedValue({
      id: 'prod-1',
      store_id: 'store-B',
      status: 'available',
      name: 'Terno Slim',
    });
    TransferModel.requestTransfer.mockRejectedValue(new Error('PRODUCT_NOT_AVAILABLE'));

    const res = await request(app).post('/api/transfers/request').send({
      product_id: 'prod-1',
      to_store_id: 'store-A',
    });

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/não está mais disponível/i);
  });

  it('POST /api/transfers/receive › Should fail when the transfer was completed concurrently', async () => {
    TransferModel.findById.mockResolvedValue({
      id: 'transf-1',
      product_id: 'prod-1',
      to_store_id: 'store-B',
      status: 'active',
    });
    TransferModel.completeTransfer.mockRejectedValue(new Error('INVALID_STATUS'));

    const res = await request(app).post('/api/transfers/receive').send({
      transfer_id: 'transf-1',
    });

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/concluída ou cancelada/i);
  });
});
