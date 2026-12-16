import { localDate } from '@/domain/dates';

/** Hands a JSON file to the browser as `steady-<name>-<today>.json`. */
export function downloadJson(contents: string, name: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `steady-${name}-${localDate()}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
