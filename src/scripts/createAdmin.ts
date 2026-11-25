import 'dotenv/config'; // Loads environment variables
import prisma from '../config/prisma';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { UserRole } from '@prisma/client';

const createAdminUser = async (): Promise<void> => {
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@loja.com';
  const adminName = process.env.ADMIN_NAME || 'Super Administrator';

  try {
    console.log('🔄 Verificando existência do Admin...');

    // 1. Check if it already exists.
    const existing = await prisma.user.findUnique({ where: { email: adminEmail } });

    if (existing) {
      console.log(
        '⚠️  The admin account already exists in the database. No action has been taken.',
      );
      process.exit(0);
    }

    // 2. Generate a secure password (NEW + 6 hexadecimal characters)
    const randomSuffix = crypto.randomBytes(3).toString('hex');
    const rawPassword = `NOVA${randomSuffix}`;

    // 3. Password hash
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(rawPassword, salt);

    // 4. Insert into database
    const newUser = await prisma.user.create({
      data: {
        name: adminName,
        email: adminEmail,
        password: hashedPassword,
        role: 'admin' as UserRole,
        is_active: true,
        must_change_password: true, // <--- Force the change on first login.
      },
    });

    console.log('✅ Admin criado com sucesso!');
    console.log('==================================================');
    console.log('📧 [MOCK EMAIL] Envio de Credenciais:');
    console.log(`👤 Usuário: ${newUser.email}`);
    console.log(`🔑 Senha Temporária: ${rawPassword}`);
    console.log('⚠️  Status: Ativo | Troca de senha obrigatória: SIM');
    console.log('==================================================');
  } catch (error) {
    console.error('❌ Erro ao criar admin:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
    process.exit(0);
  }
};

createAdminUser();
