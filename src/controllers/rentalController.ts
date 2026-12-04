import type { Request, Response } from 'express';

import {
  canAccessStore,
  getUserStoreId,
  isGlobalRole,
  resolveStoreId,
} from '../middlewares/storeScopeMiddleware';
import Product from '../models/ProductModel'; // Opcional: para validar se produtos existem
import Rental from '../models/RentalModel';

/**
 * Validates the optional fitting date (prova do traje) against the rental dates.
 * The fitting must be a valid date, on or before the pickup date (start_date,
 * same day allowed) and on or after the rental creation date (comparing dates
 * only, ignoring time).
 * Returns a PT-BR error message, or null when valid.
 */
function validateFittingDate(
  fittingDate: string | Date,
  startDate: string | Date,
  createdAt: string | Date,
): string | null {
  const fitting = new Date(fittingDate);
  if (Number.isNaN(fitting.getTime())) {
    return 'Data da prova inválida.';
  }

  const endOfStartDate = new Date(startDate);
  endOfStartDate.setHours(23, 59, 59, 999);
  if (fitting > endOfStartDate) {
    return 'A data da prova deve ser anterior ou igual à data de retirada.';
  }

  const creationDay = new Date(createdAt);
  creationDay.setHours(0, 0, 0, 0);
  if (fitting < creationDay) {
    return 'A data da prova deve ser posterior ou igual à data de criação do aluguel.';
  }

  return null;
}

interface RentalProductInput {
  id: string;
  quantity?: number;
}

// Rental statuses the client is allowed to set directly on create/update.
// All other transitions (pickup, return, cancel) have dedicated endpoints with
// their own side effects (stock movements, penalties) — accepting them here
// would silently skip those effects and corrupt the inventory state.
const CREATABLE_STATUSES = ['budget', 'reserved'];
const UPDATABLE_STATUSES = ['budget', 'reserved'];

const MAX_INSTALLMENTS = 36;

/** Returns a PT-BR error message when a money-ish field is invalid, else null. */
function validateMoneyField(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return `${label} deve ser um número válido.`;
  if (parsed < 0) return `${label} não pode ser negativo.`;
  return null;
}

/** Validates the optional fixed-installment plan. */
function validateInstallmentsConfig(config: unknown): string | null {
  if (!config) return null;
  const { count, first_due_date } = config as { count?: unknown; first_due_date?: unknown };
  const parsedCount = Number(count ?? 1);
  if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > MAX_INSTALLMENTS) {
    return `O número de parcelas deve ser um inteiro entre 1 e ${MAX_INSTALLMENTS}.`;
  }
  if (first_due_date && Number.isNaN(new Date(first_due_date as string).getTime())) {
    return 'Data de vencimento da primeira parcela inválida.';
  }
  return null;
}

export const createRental = async (req: Request, res: Response) => {
  try {
    const {
      customer_id,
      products, // Array de IDs ou objetos
      start_date,
      end_date_scheduled,
      store_id, // Opcional se for attendant
    } = req.body;

    // 1. Validações Básicas
    if (!customer_id || !products || products.length === 0) {
      return res.status(400).json({ message: 'Cliente e Produtos são obrigatórios.' });
    }
    if (!start_date || !end_date_scheduled) {
      return res.status(400).json({ message: 'Datas de retirada e devolução são obrigatórias.' });
    }

    // Data da prova (opcional): entre a data de criação e a data de retirada
    if (req.body.fitting_date) {
      const fittingError = validateFittingDate(req.body.fitting_date, start_date, new Date());
      if (fittingError) return res.status(400).json({ message: fittingError });
    }

    // Status inicial: apenas orçamento ou reserva (demais transições têm endpoints próprios)
    if (req.body.status && !CREATABLE_STATUSES.includes(req.body.status)) {
      return res.status(400).json({
        message: 'Status inicial inválido. Use "budget" (orçamento) ou "reserved" (reserva).',
      });
    }

    // Validações financeiras
    const moneyError =
      validateMoneyField(req.body.discount, 'O desconto') ||
      validateMoneyField(req.body.penalty_fee, 'A multa');
    if (moneyError) return res.status(400).json({ message: moneyError });

    const installmentsError = validateInstallmentsConfig(req.body.installments_config);
    if (installmentsError) return res.status(400).json({ message: installmentsError });

    // 2. Define a Loja
    const finalStoreId = isGlobalRole(req.user)
      ? store_id || getUserStoreId(req.user)
      : getUserStoreId(req.user);
    if (!finalStoreId) {
      return res.status(400).json({ message: 'Loja não identificada.' });
    }

    // 3. Preparar itens (buscar preço atual se não enviado)
    // Isso é importante: o frontend manda o ID, o backend busca o preço "oficial" do banco para segurança
    const itemsToSave = [];
    for (const item of products as RentalProductInput[]) {
      // Supondo que 'products' seja array de { id: '...', quantity: 1 }
      const productDb = await Product.findById(item.id);

      if (!productDb) {
        return res.status(404).json({ message: `Produto ID ${item.id} não encontrado.` });
      }

      if (!canAccessStore(req.user, productDb.store_id)) {
        return res.status(403).json({
          message: `Produto ${productDb.name} não pertence à sua loja.`,
        });
      }

      // Validação de Status (se não for orçamento)
      if (req.body.status !== 'budget' && productDb.status !== 'available') {
        return res.status(400).json({ message: `Produto ${productDb.name} não está disponível.` });
      }

      itemsToSave.push({
        product_id: productDb.id,
        unit_price: productDb.rental_price, // Pega o preço do cadastro do produto
        quantity: 1, // Por enquanto 1, trajes costumam ser únicos
      });
    }

    // 4. Chamar Model
    const result = await Rental.createTransaction({
      ...req.body,
      store_id: finalStoreId,
      user_id: req.user!.id, // Vendedor logado
      items: itemsToSave,
    });

    res.status(201).json({ status: 'success', data: result });
  } catch (error) {
    console.error('Error creating rental:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao processar aluguel.' });
  }
};

export const getRentalById = async (req: Request, res: Response) => {
  try {
    const rental = await Rental.findById(req.params.id as string);
    if (!rental) return res.status(404).json({ message: 'Aluguel não encontrado' });

    if (!canAccessStore(req.user, rental.store_id)) {
      return res.status(403).json({ message: 'Acesso negado.' });
    }

    res.status(200).json({ status: 'success', data: rental });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Erro interno' });
  }
};

export const getAllRentals = async (req: Request, res: Response) => {
  try {
    const filters: { store_id?: string; status?: string } = {};
    const storeId = resolveStoreId(req.user, req.query.store_id as string | undefined);
    if (storeId) filters.store_id = storeId;
    if (req.query.status) filters.status = req.query.status as string;

    const rentals = await Rental.findAll(filters);
    res.status(200).json({ status: 'success', data: rentals });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Erro interno' });
  }
};

export const updateRental = async (req: Request, res: Response) => {
  try {
    const rental = await Rental.findById(req.params.id as string);
    if (!rental) return res.status(404).json({ message: 'Aluguel não encontrado' });
    if (!canAccessStore(req.user, rental.store_id))
      return res.status(403).json({ message: 'Acesso negado.' });

    // Finalizados/cancelados nunca podem ser editados
    if (['returned', 'cancelled'].includes(rental.status)) {
      return res
        .status(400)
        .json({ message: 'Não é possível editar um aluguel finalizado ou cancelado.' });
    }

    // Retirados/atrasados: apenas campos financeiros (multa, desconto, observações).
    // Itens, datas e status ficam travados para não afetar o estoque.
    if (['picked_up', 'late'].includes(rental.status)) {
      const hasLockedChanges =
        req.body.products ||
        req.body.start_date ||
        req.body.end_date_scheduled ||
        'fitting_date' in req.body ||
        (req.body.status && req.body.status !== rental.status);
      if (hasLockedChanges) {
        return res.status(400).json({
          message:
            'Em um aluguel retirado ou atrasado só é possível alterar multa, desconto e observações.',
        });
      }
    }

    // Data da prova (opcional): valida contra a data de retirada vigente e a
    // data de criação do aluguel. null limpa a data, undefined mantém a atual.
    if ('fitting_date' in req.body && req.body.fitting_date) {
      const effectiveStartDate = req.body.start_date || rental.start_date;
      const fittingError = validateFittingDate(
        req.body.fitting_date,
        effectiveStartDate,
        rental.created_at as Date,
      );
      if (fittingError) return res.status(400).json({ message: fittingError });
    }

    // Transições de status com efeitos colaterais (retirada, devolução,
    // cancelamento) devem usar os endpoints dedicados — aceitá-las aqui
    // deixaria o estoque inconsistente.
    if (req.body.status && !UPDATABLE_STATUSES.includes(req.body.status)) {
      return res.status(400).json({
        message:
          'Transição de status inválida para edição. Use os endpoints de retirada, devolução ou cancelamento.',
      });
    }

    const moneyError =
      validateMoneyField(req.body.discount, 'O desconto') ||
      validateMoneyField(req.body.penalty_fee, 'A multa');
    if (moneyError) return res.status(400).json({ message: moneyError });

    let itemsToSave = null;
    if (req.body.products) {
      itemsToSave = [];
      for (const item of req.body.products as RentalProductInput[]) {
        const productDb = await Product.findById(item.id);
        if (!productDb)
          return res.status(404).json({ message: `Produto ID ${item.id} não encontrado.` });
        if (!canAccessStore(req.user, productDb.store_id))
          return res.status(403).json({
            message: `Produto ${productDb.name} não pertence à sua loja.`,
          });
        itemsToSave.push({
          product_id: productDb.id,
          unit_price: productDb.rental_price, // Busca preço oficial do banco
          quantity: item.quantity || 1,
        });
      }
    }

    const data = { ...req.body, items: itemsToSave };
    if (!isGlobalRole(req.user)) {
      delete data.store_id;
    }
    await Rental.updateRental(req.params.id as string, data);
    res.status(200).json({ status: 'success', message: 'Aluguel atualizado.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Erro ao atualizar aluguel.' });
  }
};

export const pickUpRental = async (req: Request, res: Response) => {
  try {
    const rental = await Rental.findById(req.params.id as string);
    if (!rental) return res.status(404).json({ message: 'Aluguel não encontrado' });
    if (!canAccessStore(req.user, rental.store_id))
      return res.status(403).json({ message: 'Acesso negado.' });

    if (rental.status !== 'reserved' && rental.status !== 'budget') {
      return res.status(400).json({ message: 'Status do aluguel não permite retirada.' });
    }

    await Rental.pickUp(req.params.id as string);
    res.status(200).json({ status: 'success', message: 'Retirada confirmada. Traje em uso.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Erro ao confirmar retirada.' });
  }
};

export const extendRental = async (req: Request, res: Response) => {
  try {
    const rental = await Rental.findById(req.params.id as string);
    if (!rental) return res.status(404).json({ message: 'Aluguel não encontrado' });
    if (!canAccessStore(req.user, rental.store_id))
      return res.status(403).json({ message: 'Acesso negado.' });

    if (rental.status !== 'picked_up' && rental.status !== 'late') {
      return res
        .status(400)
        .json({ message: 'Só é possível prorrogar alugueis que já foram retirados.' });
    }

    const { new_end_date, extra_amount } = req.body;
    if (!new_end_date)
      return res.status(400).json({ message: 'Nova data de devolução é obrigatória.' });
    if (Number.isNaN(new Date(new_end_date).getTime())) {
      return res.status(400).json({ message: 'Nova data de devolução inválida.' });
    }
    if (extra_amount !== undefined && extra_amount !== null && extra_amount !== '') {
      const parsedExtra = Number(extra_amount);
      if (!Number.isFinite(parsedExtra) || parsedExtra < 0) {
        return res
          .status(400)
          .json({ message: 'O valor adicional da prorrogação não pode ser negativo.' });
      }
    }

    await Rental.extendRental(req.params.id as string, new_end_date, Number(extra_amount) || 0);
    res.status(200).json({ status: 'success', message: 'Aluguel prorrogado com sucesso.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Erro ao prorrogar aluguel.' });
  }
};

export const returnRental = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const rental = await Rental.findById(id as string);
    if (!rental) return res.status(404).json({ message: 'Aluguel não encontrado' });
    if (!canAccessStore(req.user, rental.store_id))
      return res.status(403).json({ message: 'Acesso negado.' });
    if (rental.status === 'returned' || rental.status === 'cancelled') {
      return res.status(400).json({ message: 'Aluguel já foi finalizado ou cancelado.' });
    }

    // Lê a multa do corpo da requisição (opcional; ausente/zero = cálculo automático)
    let penaltyFee = 0;
    if (req.body.penalty_fee !== undefined && req.body.penalty_fee !== null && req.body.penalty_fee !== '') {
      penaltyFee = Number(req.body.penalty_fee);
      if (!Number.isFinite(penaltyFee) || penaltyFee < 0) {
        return res.status(400).json({ message: 'A multa não pode ser um valor negativo.' });
      }
    }
    // Opção de tornar produtos disponíveis imediatamente
    const makeAvailable = req.body.makeAvailable === true;

    const result = await Rental.returnRental(id as string, penaltyFee, makeAvailable);
    const message = makeAvailable
      ? 'Devolução registrada. Produtos disponíveis para novo aluguel.'
      : 'Devolução registrada. Produtos enviados para lavanderia.';
    res.status(200).json({
      status: 'success',
      message,
      penaltyFee: result.penaltyFee,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Erro ao processar devolução.' });
  }
};

export const cancelRental = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const rental = await Rental.findById(id as string);

    if (!rental) return res.status(404).json({ message: 'Aluguel não encontrado' });

    if (!canAccessStore(req.user, rental.store_id)) {
      return res.status(403).json({ message: 'Acesso negado.' });
    }

    // Bloqueia: picked_up, late, returned (já foi retirado = não cancela, devolve)
    const blockedStatuses = ['picked_up', 'late', 'returned'];
    if (blockedStatuses.includes(rental.status)) {
      return res.status(400).json({
        message: `Não é possível cancelar aluguel com status "${rental.status}". Use devolução.`,
      });
    }

    await Rental.cancelRental(id as string);

    res.status(200).json({ status: 'success', message: 'Aluguel cancelado e produtos liberados.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Erro ao cancelar aluguel.' });
  }
};

export const deleteRental = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const rental = await Rental.findById(id as string);

    if (!rental) return res.status(404).json({ message: 'Aluguel não encontrado' });

    if (!canAccessStore(req.user, rental.store_id)) {
      return res.status(403).json({ message: 'Acesso negado.' });
    }

    // Apenas status 'cancelled' pode ser excluído permanentemente
    if (rental.status !== 'cancelled') {
      return res.status(400).json({
        message:
          'Apenas itens cancelados podem ser excluídos permanentemente. Cancele o aluguel primeiro.',
      });
    }

    await Rental.deleteRental(id as string);

    res.status(200).json({ status: 'success', message: 'Aluguel excluído permanentemente.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: (error as Error).message || 'Erro ao excluir aluguel.' });
  }
};
