import express, { ErrorRequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
//import swaggerUi from 'swagger-ui-express';

// --- DOCUMENTATION IMPORT ---
import swaggerDocument from './docs/swagger';

// --- ROUTE IMPORTS ---
import authRoutes from './routes/authRoutes';
import bannerRoutes from './routes/bannerRoutes';
import categoryRoutes from './routes/categoryRoutes';
import collectionRoutes from './routes/collectionRoutes';
import customerRoutes from './routes/customerRoutes';
import dashboardRoutes from './routes/dashboard.routes';
import paymentRoutes from './routes/paymentRoutes';
import contractRoutes from './routes/contractRoutes';
import productRoutes from './routes/productRoutes';
import rentalRoutes from './routes/rentalRoutes';
import storeRoutes from './routes/storeRoutes';
import transferRoutes from './routes/transferRoutes';
import userRoutes from './routes/userRoutes';
import { apiLimiter } from './middlewares/rateLimitMiddleware';

const app = express();
app.set('trust proxy', 1);
const swaggerPath = '/api-docs';

// Security headers (X-Content-Type-Options, X-Frame-Options, HSTS, etc.).
// CSP stays off outside production so the dev-only /api-docs page (inline
// script + CDN assets) keeps working; the API itself returns JSON only.
app.use(helmet({ contentSecurityPolicy: process.env.NODE_ENV === 'production' ? undefined : false }));

// --- CORS CONFIGURATION ---

const localhostRegex = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const productionRegex = /^https?:\/\/(www\.)?madrinoivas\.com\.br$/;

const ngrokRegex = /^https:\/\/[a-z0-9-]+\.ngrok-free\.dev$/;

// Localhost and throwaway ngrok tunnels are development conveniences — in
// production only the real domain is accepted (with credentials enabled).
const isProduction = process.env.NODE_ENV === 'production';

app.use(
  cors({
    origin(origin, callback) {
      // Permite Postman, Insomnia, curl etc.
      if (!origin) {
        return callback(null, true);
      }

      if (productionRegex.test(origin)) {
        return callback(null, true);
      }

      if (!isProduction && (localhostRegex.test(origin) || ngrokRegex.test(origin))) {
        return callback(null, true);
      }

      callback(new Error(`Origem não permitida: ${origin}`));
    },
    credentials: true,
  }),
);

// --- GLOBAL MIDDLEWARES ---
// Larger JSON limit to accept the lessee signature (base64 data URL) on contract generation
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// ==================================================================================
// RENDERIZADOR NATIVO (Apenas em desenvolvimento)
// ==================================================================================

if (process.env.NODE_ENV !== 'production') {
  app.get('/api-docs', (_req, res) => {
    res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Madri Noivas API</title>
          <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.11.0/swagger-ui.min.css" />
        </head>
        <body>
          <div id="swagger-ui"></div>
          <script src="https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.11.0/swagger-ui-bundle.js"></script>
          <script>
            SwaggerUIBundle({
              spec: ${JSON.stringify(swaggerDocument)},
              dom_id: '#swagger-ui'
            });
          </script>
        </body>
      </html>
    `);
  });
} else {
  // Em produção, retorna 404
  app.get('/api-docs', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
}

// ==================================================================================
// 2º LUGAR: SECURITY & TRAFFIC CONTROL
// Protege todos os endpoints /api (incluindo /api/auth) sem interferir no Swagger.
// /api/auth/login e os fluxos de senha têm limiters dedicados mais restritos.
// ==================================================================================
app.use('/api', apiLimiter);

// --- ROOT ENDPOINT ---
app.get('/', (_req, res) => {
  res.status(200).json({
    status: 'success',
    message: 'Madri Noivas API is running',
    documentation: swaggerPath,
  });
});

// --- PUBLIC ROUTES (no auth required for home page) ---
import publicBannerRoutes from './routes/publicBannerRoutes';
import publicCollectionRoutes from './routes/publicCollectionRoutes';
import publicProductRoutes from './routes/publicProductRoutes';

app.use('/api/public/banners', publicBannerRoutes);
app.use('/api/public/collections', publicCollectionRoutes);
app.use('/api/public/products', publicProductRoutes);

// --- API DOMAIN ROUTES ---
app.use('/api/users', userRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/banners', bannerRoutes);
app.use('/api/collections', collectionRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/contracts', contractRoutes);
app.use('/api/products', productRoutes);
app.use('/api/rentals', rentalRoutes);
app.use('/api/stores', storeRoutes);
app.use('/api/transfers', transferRoutes);

// --- 404 FOR UNKNOWN API ROUTES (JSON, no HTML/stack from the Express default) ---
app.use('/api', (_req, res) => {
  res.status(404).json({ status: 'error', message: 'Rota não encontrada.' });
});

// --- GLOBAL ERROR HANDLER ---
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  // Log the stack server-side only; the client receives a generic message.
  console.error(err.stack);
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  res.status(status).json({
    status: 'error',
    message: status === 500 ? 'Erro interno do Servidor.' : 'Requisição inválida.',
  });
};
app.use(errorHandler);

export = app;
