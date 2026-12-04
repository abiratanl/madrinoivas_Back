// 1. LOAD ENVIRONMENT VARIABLES
require('dotenv').config();

const request = require('supertest');
const { v4: uuidv4 } = require('uuid');
const app = require('../src/app');
const prisma = require('../src/config/prisma');
const bcrypt = require('bcryptjs');

const testUser = {
  id: uuidv4(),
  store_id: null, // <--- ADICIONADO: Admins não têm loja específica
  name: 'Auth Test User',
  email: 'auth.test@example.com',
  password: 'testpassword123',
  role: 'admin',
};

let authToken;

describe('AUTHENTICATION (AUTH) TESTS', () => {
  beforeAll(async () => {
    // Initial cleanup
    await prisma.user.deleteMany({ where: { email: testUser.email } });

    try {
      const hashedPassword = await bcrypt.hash(testUser.password, 10);

      await prisma.user.create({
        data: {
          id: testUser.id,
          store_id: testUser.store_id,
          name: testUser.name,
          email: testUser.email,
          password: hashedPassword,
          role: testUser.role,
          is_active: true,
          must_change_password: false,
        },
      });
    } catch (error) {
      console.error('Failed to setup Auth Test user:', error);
      throw error;
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: testUser.email } });
    await prisma.$disconnect();
  });

  it('Should successfully log in and return a JWT token (200)', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({
        email: testUser.email,
        password: testUser.password,
      })
      .expect(200);

    expect(response.body.status).toBe('success');
    expect(response.body.token).toBeDefined();

    // Opcional: Verificar se o user retornado tem a estrutura nova
    expect(response.body.data.user).toHaveProperty('store_id');

    authToken = response.body.token;
  });

  it('Should fail login due to INCORRECT PASSWORD (401)', async () => {
    await request(app)
      .post('/api/auth/login')
      .send({
        email: testUser.email,
        password: 'wrongpassword',
      })
      .expect(401);
  });

  it('Should fail login due to NON-EXISTENT EMAIL (401)', async () => {
    await request(app)
      .post('/api/auth/login')
      .send({
        email: 'nonexistent@example.com',
        password: testUser.password,
      })
      .expect(401);
  });

  it('Should fail login due to MISSING FIELDS (400)', async () => {
    await request(app)
      .post('/api/auth/login')
      .send({
        email: testUser.email,
        // Senha faltando
      })
      .expect(400);
  });

  it('Should fail to access a protected route WITHOUT a token (401)', async () => {
    await request(app).get('/api/users').expect(401);
  });

  it('Should successfully access a protected route WITH a valid token (200)', async () => {
    if (!authToken) throw new Error('Token missing');

    await request(app).get('/api/users').set('Authorization', `Bearer ${authToken}`).expect(200);
  });
});
