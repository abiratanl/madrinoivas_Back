import type { Request, Response } from 'express';

import {
  canAccessStore,
  getUserStoreId,
  isGlobalRole,
  isLocalManager,
} from '../middlewares/storeScopeMiddleware';
import Product from '../models/ProductModel'; // Precisamos atualizar o produto
import Store from '../models/StoreModel';
import Transfer from '../models/TransferModel';

// 1. Solicitar Transferência (Inicia o processo)
export const requestTransfer = async (req: Request, res: Response) => {
  try {
    const { product_id, to_store_id } = req.body;
    const requesterId = req.user!.id;

    if (!product_id || !to_store_id) {
      return res.status(400).json({ message: 'ID do produto e Loja de destino são obrigatórios.' });
    }

    // Buscar produto para validar
    const product = await Product.findById(product_id);

    if (!product) {
      return res.status(404).json({ message: 'Produto não encontrado.' });
    }

    if (product.status !== 'available') {
      return res
        .status(400)
        .json({ message: `Produto não está disponível (Status atual: ${product.status}).` });
    }

    if (product.store_id === to_store_id) {
      return res.status(400).json({ message: 'O produto já se encontra na loja de destino.' });
    }

    if (!isGlobalRole(req.user) && !canAccessStore(req.user, product.store_id)) {
      return res.status(403).json({ message: 'Acesso negado a produtos de outra loja.' });
    }

    // --- LÓGICA DE TRANSAÇÃO (atômica: status do produto + registro) ---
    let newTransfer;
    try {
      newTransfer = await Transfer.requestTransfer(
        {
          product_id,
          from_store_id: product.store_id,
          to_store_id,
          requested_by: requesterId,
        },
        ['available'],
      );
    } catch (error) {
      if ((error as Error).message === 'PRODUCT_NOT_AVAILABLE') {
        return res
          .status(400)
          .json({ message: 'Produto não está mais disponível para transferência.' });
      }
      throw error;
    }

    res.status(201).json({
      status: 'success',
      message: 'Transferência iniciada. Produto em trânsito.',
      data: newTransfer,
    });
  } catch (error) {
    console.error('Erro ao solicitar transferência:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno ao processar transferência.' });
  }
};

// 2. Receber Produto (Finaliza o processo)
export const receiveTransfer = async (req: Request, res: Response) => {
  try {
    const { transfer_id } = req.body;
    const userId = req.user!.id;

    const transfer = await Transfer.findById(transfer_id);

    if (!transfer) {
      return res.status(404).json({ message: 'Transferência não encontrada.' });
    }

    if (transfer.status !== 'active') {
      return res.status(400).json({ message: 'Esta transferência já foi concluída ou cancelada.' });
    }

    // Segurança: apenas admin/owner ou alguém da loja de destino pode confirmar.
    if (!canAccessStore(req.user, transfer.to_store_id)) {
      return res
        .status(403)
        .json({ message: 'Apenas funcionários da loja de destino podem receber o produto.' });
    }

    // --- LÓGICA DE FINALIZAÇÃO (atômica: move o produto e conclui a transferência) ---
    try {
      await Transfer.completeTransfer(transfer_id, userId);
    } catch (error) {
      if ((error as Error).message === 'NOT_FOUND') {
        return res.status(404).json({ message: 'Transferência não encontrada.' });
      }
      if ((error as Error).message === 'INVALID_STATUS') {
        return res
          .status(400)
          .json({ message: 'Esta transferência já foi concluída ou cancelada.' });
      }
      throw error;
    }

    res.status(200).json({
      status: 'success',
      message: 'Produto recebido com sucesso! Estoque atualizado.',
    });
  } catch (error) {
    console.error('Erro ao receber transferência:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno.' });
  }
};

// 3. Listar Transferências (Pendentes ou Histórico)
export const getMyTransfers = async (req: Request, res: Response) => {
  try {
    const filters: { store_id?: string; to_store_id?: string; status?: string } = {};
    const userStoreId = getUserStoreId(req.user);

    if (isLocalManager(req.user)) {
      // O gerente local acompanha transferências enviadas e recebidas.
      filters.store_id = userStoreId as string;
    } else if (userStoreId && !isGlobalRole(req.user)) {
      // Funcionários continuam a ver o que está a chegar à sua loja.
      filters.to_store_id = userStoreId;
    } else if (req.query.store_id) {
      filters.store_id = req.query.store_id as string;
    }

    // Podemos passar status via query (ex: ?status=active)
    if (req.query.status) {
      filters.status = req.query.status as string;
    }

    const transfers = await Transfer.findAll(filters);
    res.status(200).json({ status: 'success', data: transfers });
  } catch (error) {
    console.error('Erro ao listar transferências:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno.' });
  }
};

// 4. Iniciar Transferência a partir do Produto (Frontend: POST /products/:productId/transfer)
export const requestTransferFromProduct = async (req: Request, res: Response) => {
  try {
    const { productId } = req.params;
    const { to_store_id, notes } = req.body;
    const requesterId = req.user!.id;

    if (!to_store_id) {
      return res.status(400).json({ message: 'Loja de destino é obrigatória.' });
    }

    // Buscar produto para validar
    const product = await Product.findById(productId as string);

    if (!product) {
      return res.status(404).json({ message: 'Produto não encontrado.' });
    }

    // Permitir transferência de: available, reserved, maintenance
    const allowedStatuses = ['available', 'reserved', 'maintenance'];
    if (!allowedStatuses.includes(product.status)) {
      return res
        .status(400)
        .json({ message: `Produto não pode ser transferido (Status atual: ${product.status}).` });
    }

    if (product.store_id === to_store_id) {
      return res.status(400).json({ message: 'O produto já se encontra na loja de destino.' });
    }

    if (!isGlobalRole(req.user) && !canAccessStore(req.user, product.store_id)) {
      return res.status(403).json({ message: 'Acesso negado a produtos de outra loja.' });
    }

    // Atômico: status do produto + registro da transferência
    let newTransfer;
    try {
      newTransfer = await Transfer.requestTransfer(
        {
          product_id: productId as string,
          from_store_id: product.store_id,
          to_store_id,
          requested_by: requesterId,
          notes: notes || null,
        },
        allowedStatuses as ('available' | 'reserved' | 'maintenance')[],
      );
    } catch (error) {
      if ((error as Error).message === 'PRODUCT_NOT_AVAILABLE') {
        return res
          .status(400)
          .json({ message: 'Produto não está mais disponível para transferência.' });
      }
      throw error;
    }

    res.status(201).json({
      status: 'success',
      message: 'Transferência iniciada. Produto em trânsito.',
      data: newTransfer,
    });
  } catch (error) {
    console.error('Erro ao solicitar transferência:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno ao processar transferência.' });
  }
};

// 5. Receber Transferência a partir do Produto (Frontend: POST /products/:productId/receive)
export const receiveTransferFromProduct = async (req: Request, res: Response) => {
  try {
    const { productId } = req.params;
    const { transfer_id } = req.body;
    const userId = req.user!.id;

    const transfer = await Transfer.findById(transfer_id);

    if (!transfer) {
      return res.status(404).json({ message: 'Transferência não encontrada.' });
    }

    if (transfer.product_id !== productId) {
      return res.status(400).json({ message: 'Transferência não corresponde a este produto.' });
    }

    if (transfer.status !== 'active') {
      return res.status(400).json({ message: 'Esta transferência já foi concluída ou cancelada.' });
    }

    // Segurança: apenas admin/owner ou alguém da loja de destino pode confirmar.
    if (!canAccessStore(req.user, transfer.to_store_id)) {
      return res
        .status(403)
        .json({ message: 'Apenas funcionários da loja de destino podem receber o produto.' });
    }

    // Atômico: move o produto para a loja de destino e conclui a transferência
    try {
      await Transfer.completeTransfer(transfer_id, userId);
    } catch (error) {
      if ((error as Error).message === 'NOT_FOUND') {
        return res.status(404).json({ message: 'Transferência não encontrada.' });
      }
      if ((error as Error).message === 'INVALID_STATUS') {
        return res
          .status(400)
          .json({ message: 'Esta transferência já foi concluída ou cancelada.' });
      }
      throw error;
    }

    res.status(200).json({
      status: 'success',
      message: 'Produto recebido com sucesso! Estoque atualizado.',
    });
  } catch (error) {
    console.error('Erro ao receber transferência:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno.' });
  }
};

// 6. Listar Transferências de um Produto (Frontend: GET /products/:productId/transfers)
export const getTransfersByProduct = async (req: Request, res: Response) => {
  try {
    const { productId } = req.params;

    let transfers = await Transfer.findAll({ product_id: productId as string });

    if (isLocalManager(req.user)) {
      const userStoreId = getUserStoreId(req.user);
      transfers = transfers.filter(
        (transfer) =>
          String(transfer.from_store_id) === String(userStoreId) ||
          String(transfer.to_store_id) === String(userStoreId),
      );
    }

    res.status(200).json({ status: 'success', data: transfers });
  } catch (error) {
    console.error('Erro ao listar transferências do produto:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno.' });
  }
};

// 7. Cancelar Transferência (Frontend: PATCH /transfers/:id/cancel)
export const cancelTransfer = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user!.id;

    const transfer = await Transfer.findById(id as string);

    if (!transfer) {
      return res.status(404).json({ message: 'Transferência não encontrada.' });
    }

    if (transfer.status !== 'active') {
      return res
        .status(400)
        .json({ message: 'Apenas transferências ativas podem ser canceladas.' });
    }

    // Verificar se o produto está em 'transferring'
    if (transfer.product && transfer.product.status !== 'transferring') {
      return res.status(400).json({ message: 'Produto não está em transferência.' });
    }

    // Segurança: admin/owner ou loja de origem.
    if (!canAccessStore(req.user, transfer.from_store_id)) {
      return res
        .status(403)
        .json({ message: 'Você não tem permissão para cancelar esta transferência.' });
    }

    // Usar transaction no model
    await Transfer.cancelTransfer(id as string, userId);

    res.status(200).json({
      status: 'success',
      message: 'Transferência cancelada com sucesso! Produto disponível novamente.',
      data: { transferId: id, productId: transfer.product_id },
    });
  } catch (error) {
    console.error('Erro ao cancelar transferência:', error);

    if ((error as Error).message === 'NOT_FOUND') {
      return res.status(404).json({ message: 'Transferência não encontrada.' });
    }
    if ((error as Error).message === 'INVALID_STATUS') {
      return res
        .status(400)
        .json({ message: 'Apenas transferências ativas podem ser canceladas.' });
    }

    res.status(500).json({ status: 'error', message: 'Erro interno ao cancelar transferência.' });
  }
};

// 8. Atualizar Transferência (Frontend: PUT /transfers/:id)
export const updateTransfer = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { to_store_id, notes } = req.body;

    const transfer = await Transfer.findById(id as string);

    if (!transfer) {
      return res.status(404).json({ message: 'Transferência não encontrada.' });
    }

    if (transfer.status !== 'active') {
      return res.status(400).json({ message: 'Apenas transferências ativas podem ser editadas.' });
    }

    // Segurança: admin/owner ou loja de origem.
    if (!canAccessStore(req.user, transfer.from_store_id)) {
      return res
        .status(403)
        .json({ message: 'Você não tem permissão para editar esta transferência.' });
    }

    // Validar se to_store_id é diferente da loja atual do produto
    if (to_store_id && String(to_store_id) === String(transfer.product.store_id)) {
      return res.status(400).json({ message: 'O produto já se encontra na loja de destino.' });
    }

    // Validar se to_store_id é diferente da loja de origem
    if (to_store_id && String(to_store_id) === String(transfer.from_store_id)) {
      return res
        .status(400)
        .json({ message: 'A loja de destino deve ser diferente da loja de origem.' });
    }

    // Validar se to_store_id existe (opcional - verificar se a loja existe)
    if (to_store_id) {
      const store = await Store.findById(to_store_id);
      if (!store) {
        return res.status(404).json({ message: 'Loja de destino não encontrada.' });
      }
    }

    const updateData: { to_store_id?: string; notes?: string | null } = {};
    if (to_store_id !== undefined) updateData.to_store_id = to_store_id;
    if (notes !== undefined) updateData.notes = notes;

    await Transfer.update(id as string, updateData);

    // Buscar transferência atualizada
    const updatedTransfer = await Transfer.findById(id as string);

    res.status(200).json({
      status: 'success',
      message: 'Transferência atualizada com sucesso.',
      data: updatedTransfer,
    });
  } catch (error) {
    console.error('Erro ao atualizar transferência:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno ao atualizar transferência.' });
  }
};
