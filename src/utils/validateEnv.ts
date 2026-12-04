const MIN_JWT_SECRET_LENGTH = 32;

const REQUIRED_ENV_VARS = [
  'PORT',
  'API_URL',
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  // Cloudflare R2 / S3 storage (always active: product images, avatars, documents)
  'AWS_ENDPOINT',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_BUCKET',
  'AWS_URL',
  // SMTP (password reset, credentials delivery)
  'EMAIL_HOST',
  'EMAIL_PORT',
  'EMAIL_USER',
  'EMAIL_PASS',
  'EMAIL_FROM',
] as const;

// Integrations that are only required when explicitly enabled
const CONDITIONAL_ENV_VARS: ReadonlyArray<{
  enabledWhen: string;
  required: readonly string[];
}> = [
  {
    enabledWhen: 'WHATSAPP_ENABLED',
    required: ['WHATSAPP_API_URL', 'WHATSAPP_API_TOKEN'],
  },
];

// Accepts plain seconds ("3600") or jsonwebtoken/ms duration strings ("1h", "7d", "2 days")
const JWT_EXPIRES_IN_PATTERN =
  /^\d+$|^\d+\s*(ms|secs?|seconds?|mins?|minutes?|hrs?|hours?|days?|weeks?|years?|s|m|h|d|w|y)$/i;

/**
 * Validates that all required environment variables are set.
 * If any are missing or invalid, the process exits to fail fast at boot.
 */
const validateEnv = (): void => {
  const errors: string[] = [];

  for (const key of REQUIRED_ENV_VARS) {
    if (!process.env[key]) {
      errors.push(`Missing required variable: ${key}`);
    }
  }

  for (const { enabledWhen, required } of CONDITIONAL_ENV_VARS) {
    if (process.env[enabledWhen] === 'true') {
      for (const key of required) {
        if (!process.env[key]) {
          errors.push(`Missing variable: ${key} (required while ${enabledWhen} === 'true')`);
        }
      }
    }
  }

  const jwtSecret = process.env.JWT_SECRET;
  if (jwtSecret && jwtSecret.length < MIN_JWT_SECRET_LENGTH) {
    errors.push(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long (current: ${jwtSecret.length}). ` +
        'Generate a strong one with: openssl rand -base64 32',
    );
  }

  const jwtExpiresIn = process.env.JWT_EXPIRES_IN;
  if (jwtExpiresIn && !JWT_EXPIRES_IN_PATTERN.test(jwtExpiresIn)) {
    errors.push(
      `JWT_EXPIRES_IN has an invalid format: "${jwtExpiresIn}". ` +
        'Use seconds (e.g. "3600") or a duration string (e.g. "1h", "7d").',
    );
  }

  if (errors.length > 0) {
    console.error('❌ CRITICAL ERROR: Invalid environment configuration:');
    errors.forEach((error) => {
      console.error(`   - ${error}`);
    });
    console.error('Please check your .env file.');

    // Exit the process with failure code
    process.exit(1);
  }
};

// `export =` keeps compatibility with existing CommonJS consumers.
export = validateEnv;
