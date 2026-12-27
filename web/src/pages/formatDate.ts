/** Date and time as Finnish users read them, e.g. "27.12.2026 9.00". */
export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('fi-FI', { dateStyle: 'short', timeStyle: 'short' });
}
