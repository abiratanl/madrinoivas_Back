import prisma from '../config/prisma';
import bcrypt from 'bcryptjs';
import { AddressType, ContactType, ProductStatus, UserRole } from '@prisma/client';

interface SeedStore {
  name: string;
  code: string;
  id?: string;
}

interface SeedUser {
  name: string;
  email: string;
  role: string;
  store_id?: string;
  id?: string;
}

interface SeedCategory {
  name: string;
  id?: string;
}

interface SeedProduct {
  name: string;
  rental_price: number;
  store_id?: string;
  category_id?: string;
  code: string;
}

async function seed(): Promise<void> {
  console.log('🌱 Iniciando Seed do Banco de Dados...');

  try {
    // 1. Cleanup (TRUNCATE ... CASCADE covers the foreign keys)
    console.log('🧹 Limpando tabelas antigas...');
    await prisma.$executeRaw`
      TRUNCATE TABLE
        payments,
        installments,
        rental_items,
        rentals,
        product_transfers,
        product_images,
        product_logs,
        banners,
        products,
        collections,
        categories,
        contracts,
        receipts,
        users,
        contacts,
        addresses,
        customers,
        stores
      CASCADE
    `;

    // 2. Create 3 STORES
    console.log('🏢 Criando 3 Lojas...');
    const stores: SeedStore[] = [
      { name: 'Loja Matriz (Centro)', code: 'MTZ' },
      { name: 'Filial Shopping', code: 'SHP' },
      { name: 'Quiosque Bairro', code: 'QSK' },
    ];

    for (const s of stores) {
      const store = await prisma.store.create({ data: { name: s.name } });
      s.id = store.id;
      await prisma.contact.create({
        data: {
          store_id: s.id,
          type: 'whatsapp' as ContactType,
          value: '11999999999',
          is_primary: true,
        },
      });
    }

    // 3. Create 3 USERS (default password: 123456)
    console.log('👤 Criando 3 Usuários...');
    const hashedPassword = await bcrypt.hash('123456', 10);
    const users: SeedUser[] = [
      {
        name: 'Admin Matriz',
        email: 'admin@teste.com',
        role: 'admin',
        store_id: stores[0]!.id,
      },
      {
        name: 'Gerente Shopping',
        email: 'gerente@teste.com',
        role: 'owner',
        store_id: stores[1]!.id,
      },
      {
        name: 'Vendedor Bairro',
        email: 'vendedor@teste.com',
        role: 'attendant',
        store_id: stores[2]!.id,
      },
    ];

    for (const u of users) {
      const user = await prisma.user.create({
        data: {
          name: u.name,
          email: u.email,
          role: u.role as UserRole,
          store_id: u.store_id,
          password: hashedPassword,
          must_change_password: false,
        },
      });
      u.id = user.id;
    }

    // 4. Create 3 CATEGORIES
    console.log('🏷️ Criando 3 Categorias...');
    const categories: SeedCategory[] = [
      { name: 'Vestidos de Noiva' },
      { name: 'Ternos Slim' },
      { name: 'Acessórios de Luxo' },
    ];

    for (const c of categories) {
      const category = await prisma.category.create({ data: { name: c.name } });
      c.id = category.id;
    }

    // 5. Create 3 PRODUCTS
    console.log('👗 Criando 3 Produtos...');
    const products: SeedProduct[] = [
      {
        name: 'Vestido Sereia Branco',
        rental_price: 1500.0,
        store_id: stores[0]!.id,
        category_id: categories[0]!.id,
        code: 'NOIVA-01',
      },
      {
        name: 'Terno Azul Marinho',
        rental_price: 450.0,
        store_id: stores[1]!.id,
        category_id: categories[1]!.id,
        code: 'TERNO-01',
      },
      {
        name: 'Tiara de Cristal',
        rental_price: 80.0,
        store_id: stores[2]!.id,
        category_id: categories[2]!.id,
        code: 'ACESS-01',
      },
    ];

    for (const p of products) {
      await prisma.product.create({
        data: {
          name: p.name,
          rental_price: p.rental_price,
          store_id: p.store_id!,
          category_id: p.category_id,
          code: p.code,
          status: 'available' as ProductStatus,
        },
      });
    }

    // 6. Create 3 CUSTOMERS (with address and contact)
    console.log('🤝 Criando 3 Clientes...');
    const customers = [
      { name: 'Maria da Silva', cpf: '111.111.111-11' },
      { name: 'João Souza', cpf: '222.222.222-22' },
      { name: 'Ana Pereira', cpf: '333.333.333-33' },
    ];

    for (const cus of customers) {
      const customer = await prisma.customer.create({ data: cus });

      await prisma.contact.create({
        data: {
          customer_id: customer.id,
          type: 'whatsapp' as ContactType,
          value: '11900000000',
          is_primary: true,
        },
      });

      await prisma.address.create({
        data: {
          customer_id: customer.id,
          type: 'residential' as AddressType,
          zip_code: '12000000',
          street: 'Rua Exemplo',
          number: '100',
          city: 'Cidade Teste',
          state: 'SP',
          is_default: true,
        },
      });
    }

    console.log('✅ SEED CONCLUÍDO COM SUCESSO!');
    console.log('------------------------------------------------');
    console.log(`🔑 Login Admin:    ${users[0]!.email} | Senha: 123456 (Loja 1)`);
    console.log(`🔑 Login Owner:    ${users[1]!.email} | Senha: 123456 (Loja 2)`);
    console.log(`🔑 Login Attendant: ${users[2]!.email} | Senha: 123456 (Loja 3)`);
    console.log('------------------------------------------------');
    process.exit(0);
  } catch (error) {
    console.error('❌ Erro no seed:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

seed();
