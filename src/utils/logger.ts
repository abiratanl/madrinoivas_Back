type LogLevel = 'info' | 'warn' | 'error';

const write = (level: LogLevel, message: string, ...args: unknown[]): void => {
  const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}`;
  if (level === 'error') {
    console.error(line, ...args);
  } else if (level === 'warn') {
    console.warn(line, ...args);
  } else {
    console.log(line, ...args);
  }
};

/**
 * Minimal leveled logger. New code should use this instead of bare console.*
 * so log severity and timestamps stay consistent.
 */
const logger = {
  info: (message: string, ...args: unknown[]): void => write('info', message, ...args),
  warn: (message: string, ...args: unknown[]): void => write('warn', message, ...args),
  error: (message: string, ...args: unknown[]): void => write('error', message, ...args),
};

export = logger;
