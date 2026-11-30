import type { ScrobbleInputDto } from '../contracts/api.contracts.js';
import { MAX_SCROBBLES_PER_REQUEST } from '../lastfm/lastfm.service.js';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** Last.fm rejects scrobbles too far ahead of its clock; allow a little client skew. */
const FUTURE_TOLERANCE_SECONDS = 5 * 60;
const MAX_TEXT_LENGTH = 512;
/** Earliest timestamp that makes sense (Last.fm launched in 2002). */
const MIN_TIMESTAMP = Date.UTC(2002, 0, 1) / 1000;

function requiredText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) throw new ValidationError(`${field} é obrigatório`);
  const trimmed = value.trim();
  if (trimmed.length > MAX_TEXT_LENGTH) throw new ValidationError(`${field} excede ${MAX_TEXT_LENGTH} caracteres`);
  return trimmed;
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return requiredText(value, field);
}

export function parseScrobbleBatch(body: unknown, nowSeconds: number = Math.floor(Date.now() / 1000)): ScrobbleInputDto[] {
  const scrobbles = (body as { scrobbles?: unknown } | null)?.scrobbles;
  if (!Array.isArray(scrobbles)) throw new ValidationError('Corpo inválido: esperado { scrobbles: [...] }');
  if (scrobbles.length === 0 || scrobbles.length > MAX_SCROBBLES_PER_REQUEST) {
    throw new ValidationError(`Envie entre 1 e ${MAX_SCROBBLES_PER_REQUEST} scrobbles por lote`);
  }

  return scrobbles.map((raw: unknown, index): ScrobbleInputDto => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const prefix = `scrobbles[${index}]`;
    const timestamp = item['timestamp'];
    if (typeof timestamp !== 'number' || !Number.isInteger(timestamp)) throw new ValidationError(`${prefix}.timestamp deve ser inteiro (UNIX, segundos)`);
    if (timestamp < MIN_TIMESTAMP) throw new ValidationError(`${prefix}.timestamp é anterior a 2002`);
    if (timestamp > nowSeconds + FUTURE_TOLERANCE_SECONDS) throw new ValidationError(`${prefix}.timestamp está no futuro`);

    const duration = item['duration'];
    if (duration !== undefined && (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1 || duration > 86_400)) {
      throw new ValidationError(`${prefix}.duration deve ser um inteiro entre 1 e 86400 segundos`);
    }

    const album = optionalText(item['album'], `${prefix}.album`);
    const albumArtist = optionalText(item['albumArtist'], `${prefix}.albumArtist`);
    return {
      artist: requiredText(item['artist'], `${prefix}.artist`),
      track: requiredText(item['track'], `${prefix}.track`),
      timestamp,
      ...(album ? { album } : {}),
      ...(albumArtist ? { albumArtist } : {}),
      ...(typeof duration === 'number' ? { duration } : {}),
    };
  });
}

export function parseQueryText(value: unknown, field: string, maxLength = 200): string {
  if (typeof value !== 'string' || value.trim().length === 0) throw new ValidationError(`Parâmetro ${field} é obrigatório`);
  return value.trim().slice(0, maxLength);
}
