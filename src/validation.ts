import { HttpError } from './http.js';

export const CODE_REGEX = /^[a-z0-9-_]{2,32}$/;

/** Коды, которые нельзя занимать: root — служебный код для "/", остальные — служебные пути. */
export const RESERVED_CODES: ReadonlySet<string> = new Set(['root', 'healthz', 'api', 'r', 'admin']);

export function validateCode(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_CODE', 'Укажите код ссылки: 2–32 символа, только a-z, 0-9, дефис и подчёркивание');
  }
  const code = value.trim();
  if (!CODE_REGEX.test(code)) {
    throw new HttpError(400, 'INVALID_CODE', 'Код ссылки: 2–32 символа, только a-z, 0-9, дефис и подчёркивание');
  }
  if (RESERVED_CODES.has(code)) {
    throw new HttpError(400, 'CODE_RESERVED', 'Этот код зарезервирован — выберите другой');
  }
  return code;
}

export function validateTitle(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_TITLE', 'Укажите название ссылки (до 120 символов)');
  }
  const title = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const length = Array.from(title).length;
  if (length < 1 || length > 120) {
    throw new HttpError(400, 'INVALID_TITLE', 'Укажите название ссылки (до 120 символов)');
  }
  return title;
}

/** Разрешены только http:// и https://. javascript:, data:, file: и подобные схемы отклоняются. */
export function validateTargetUrl(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_TARGET_URL', 'Укажите целевой URL, начинающийся с http:// или https://');
  }
  const raw = value.trim();
  if (!raw || raw.length > 2048 || !/^https?:\/\//i.test(raw)) {
    throw new HttpError(400, 'INVALID_TARGET_URL', 'Укажите целевой URL, начинающийся с http:// или https://');
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new HttpError(400, 'INVALID_TARGET_URL', 'Некорректный целевой URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'INVALID_TARGET_URL', 'Разрешены только ссылки http:// и https://');
  }
  if (parsed.href.length > 2048) {
    throw new HttpError(400, 'INVALID_TARGET_URL', 'Целевой URL слишком длинный');
  }
  return parsed.href;
}
