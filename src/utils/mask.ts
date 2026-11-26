/**
 * Masks a phone number for logging, keeping only the last 4 digits visible.
 * Example: '5511987654321' -> '********4321'
 */
export const maskPhone = (phone: string): string => {
  const digits = String(phone || '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
};
