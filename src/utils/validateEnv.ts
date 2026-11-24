const REQUIRED_ENV_VARS = ['PORT', 'DATABASE_URL'] as const;

/**
 * Validates that all required environment variables are set.
 * If any are missing, the process will exit to prevent runtime errors.
 */
const validateEnv = (): void => {
  const missingVars = REQUIRED_ENV_VARS.filter((key) => !process.env[key]);

  if (missingVars.length > 0) {
    console.error('❌ CRITICAL ERROR: Missing required environment variables:');
    missingVars.forEach((key) => {
      console.error(`   - ${key}`);
    });
    console.error('Please check your .env file.');

    // Exit the process with failure code
    process.exit(1);
  }
};

// `export =` keeps compatibility with existing CommonJS consumers.
export = validateEnv;
