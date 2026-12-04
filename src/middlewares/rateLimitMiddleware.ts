import type { RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';

const isDev = process.env.NODE_ENV !== 'production';
// Forced rate-limit test run (tests/ratelimit.test.js sets TEST_RATE_LIMIT=true)
const isForcedLimitTest = process.env.NODE_ENV === 'test' && process.env.TEST_RATE_LIMIT === 'true';

const apiLimiterConfig = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10000 : 100, // High limit in dev, 100 in prod
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: 'error',
    message: 'Muitas requisições deste IP, tente novamente mais tarde.',
  },
});

const loginLimiterConfig = rateLimit({
  windowMs: 15 * 60 * 1000,
  // 5 attempts per window (documented behavior and forced-test value); high limit in dev
  max: isForcedLimitTest ? 5 : isDev ? 1000 : 5,
  message: {
    status: 'error',
    message: 'Muitas tentativas de login. Tente novamente mais tarde.',
  },
});

// Same 5/15min budget for credential-sensitive flows: prevents email bombing
// via forgot-password and brute-force/abuse on reset/change-password.
const sensitiveAuthLimiterConfig = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isForcedLimitTest ? 5 : isDev ? 1000 : 5,
  message: {
    status: 'error',
    message: 'Muitas tentativas. Tente novamente mais tarde.',
  },
});

/**
 * Smart wrapper: skips the rate limiter during test runs unless the
 * rate-limit behavior itself is under test (TEST_RATE_LIMIT=true).
 */
const limiterWrapper = (limiterInstance: RequestHandler): RequestHandler => {
  return (req, res, next) => {
    if (process.env.NODE_ENV === 'test' && process.env.TEST_RATE_LIMIT !== 'true') {
      next();
      return;
    }
    limiterInstance(req, res, next);
  };
};

export const apiLimiter = limiterWrapper(apiLimiterConfig);
export const loginLimiter = limiterWrapper(loginLimiterConfig);
export const sensitiveAuthLimiter = limiterWrapper(sensitiveAuthLimiterConfig);
