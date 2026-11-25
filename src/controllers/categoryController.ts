import type { Request, Response } from 'express';

import Category from '../models/CategoryModel';

export const getAllCategories = async (_req: Request, res: Response) => {
  try {
    const categories = await Category.findAll();
    res.status(200).json({ status: 'success', data: categories });
  } catch (error) {
    console.error('Error getting categories:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno ao buscar categorias.' });
  }
};

export const getCategoryById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const category = await Category.findById(id as string);

    if (!category) {
      return res.status(404).json({ status: 'error', message: 'Categoria não encontrada.' });
    }

    res.status(200).json({ status: 'success', data: category });
  } catch (error) {
    console.error('Error getting category:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno.' });
  }
};

export const createCategory = async (req: Request, res: Response) => {
  try {
    const { name, description, parent_id } = req.body;

    if (!name) {
      return res
        .status(400)
        .json({ status: 'error', message: 'O nome da categoria é obrigatório.' });
    }

    const newCategory = await Category.create({ name, description, parent_id });

    res.status(201).json({ status: 'success', data: newCategory });
  } catch (error) {
    console.error('Error creating category:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao criar categoria.' });
  }
};

export const updateCategory = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updated = await Category.update(id as string, req.body);

    if (!updated) {
      return res
        .status(404)
        .json({ status: 'error', message: 'Categoria não encontrada ou nada para atualizar.' });
    }

    res.status(200).json({ status: 'success', message: 'Categoria atualizada com sucesso.' });
  } catch (error) {
    console.error('Error updating category:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao atualizar categoria.' });
  }
};

export const deleteCategory = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await Category.delete(id as string);

    if (!deleted) {
      return res.status(404).json({ status: 'error', message: 'Categoria não encontrada.' });
    }

    res.status(200).json({ status: 'success', message: 'Categoria removida com sucesso.' });
  } catch (error) {
    // Foreign key error handling (if there are linked products and no cascade)
    if ((error as { code?: string }).code === 'P2003') {
      return res.status(400).json({
        status: 'error',
        message: 'Não é possível excluir esta categoria pois existem produtos vinculados a ela.',
      });
    }
    console.error('Error deleting category:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao deletar categoria.' });
  }
};
