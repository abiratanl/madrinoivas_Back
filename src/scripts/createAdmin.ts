import 'dotenv/config'; // Loads environment variables
import prisma from '../config/prisma';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { UserRole } from '@prisma/client';
import * as emailService from '../services/emailService';

const isProduction = process.env.NODE_ENV === 'production';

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
      return;
    }

    // 2. Generate a strong temporary password (~72 bits of entropy)
    const rawPassword = crypto.randomBytes(9).toString('base64url');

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

    // 5. Deliver the credentials by e-mail instead of printing them to stdout
    const sent = await emailService.sendEmail({
      to: newUser.email,
      subject: 'Madri Noivas — Credenciais de acesso do administrador',
      text: `Olá, ${adminName}.

Sua conta de administrador foi criada com sucesso.

Login: ${adminEmail}
Senha Temporária: ${rawPassword}

Por segurança, você deverá alterar esta senha no primeiro acesso.
Se você não solicitou esta conta, ignore este e-mail.`,
    });

    console.log('✅ Admin criado com sucesso!');
    if (sent) {
      console.log(`📧 Credenciais enviadas por e-mail para ${adminEmail}.`);
    } else {
      console.warn(
        '⚠️  Não foi possível enviar o e-mail de credenciais. ' +
          'Use o fluxo de "esqueci a senha" (/api/auth/forgot-password) para definir uma nova senha.',
      );
    }
    if (!isProduction) {
      // Convenience for local development only — never printed in production.
      console.log(`🔑 Senha Temporária (somente ambiente não-prod): ${rawPassword}`);
    }
    console.log('⚠️  Status: Ativo | Troca de senha obrigatória: SIM');
  } catch (error) {
    console.error('❌ Erro ao criar admin:', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
};

createAdminUser();
