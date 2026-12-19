import type { Language } from '@gwj/shared-types';

interface Table {
  headings: string[];
  rows: string[][];
}

/** A deliberately small subset shared by the worker and the enhanced reader.
 * Never invent a missing observation, or discard an extra source cell. */
export function plainTable(lines: readonly string[]): Table | null {
  if (lines.length < 3 || !lines.every((line) => /^\|.+\|$/u.test(line) && !line.includes('\\')))
    return null;
  const [headings, divider, ...rows] = lines.map((line) =>
    line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim()),
  );
  if (
    !headings ||
    !divider ||
    headings.length < 2 ||
    headings.length !== divider.length ||
    !divider.every((cell) => /^:?-+:?$/.test(cell)) ||
    rows.some((row) => row.length !== headings.length)
  )
    return null;
  return { headings, rows };
}

interface Value {
  label: string;
  text: string;
  number: number;
}
interface Measure {
  name: string;
  values: Value[];
}
interface Place {
  label: string;
  lat: number;
  lon: number;
  coordinates: string;
}
export interface Exploration {
  tableLabel: string;
  measures: Measure[];
  places: Place[];
}

const LATITUDE = /^(lat|latitude|latitud)$/i;
const LONGITUDE = /^(lon|lng|longitude|longitud)$/i;
const MAX_ROWS = 30;
const MAX_MEASURES = 5;

function number(text: string, lang: Language, coordinate = false) {
  const decimal = coordinate ? '[.,]' : lang === 'en' ? '\\.' : ',';
  if (!new RegExp(`^[+−-]?\\d+(?:${decimal}\\d+)?$`).test(text)) return null;
  const parsed = Number(text.replace('−', '-').replace(',', '.'));
  return Number.isFinite(parsed) && Math.abs(parsed) <= Number.MAX_SAFE_INTEGER ? parsed : null;
}

/** Reject ambiguous numbers, mixed units, repeated labels and impossible points.
 * The original table is always rendered regardless of chart eligibility. */
export function exploreTable(markdown: string, lang: Language): Exploration | null {
  const table = plainTable(
    markdown
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim()),
  );
  if (!table) return null;
  const { headings, rows } = table;
  if (rows.length < 2 || rows.length > MAX_ROWS || headings.length > MAX_MEASURES + 3) return null;
  const labels = rows.map((row) => row[0] ?? '');
  const valid = (names: string[]) =>
    new Set(names).size === names.length &&
    names.every((name) => name && !/[*\x60<>[\]~]/.test(name));
  if (!valid(headings) || !valid(labels)) return null;
  const latitude = headings.findIndex((name) => LATITUDE.test(name));
  const longitude = headings.findIndex((name) => LONGITUDE.test(name));
  const places: Place[] = [];
  if (latitude !== -1 || longitude !== -1) {
    if (
      latitude < 1 ||
      longitude < 1 ||
      headings.filter((name) => LATITUDE.test(name) || LONGITUDE.test(name)).length !== 2
    )
      return null;
    for (const row of rows) {
      const latText = row[latitude] ?? '';
      const lonText = row[longitude] ?? '';
      const lat = number(latText, lang, true);
      const lon = number(lonText, lang, true);
      if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      places.push({ label: row[0] ?? '', lat, lon, coordinates: `${latText}°, ${lonText}°` });
    }
  }
  const measures: Measure[] = [];
  for (const [column, name] of headings.entries()) {
    if (column === 0 || column === latitude || column === longitude) continue;
    if (measures.length === MAX_MEASURES) return null;
    const percent = rows[0]?.[column]?.endsWith('%');
    const values: Value[] = [];
    for (const row of rows) {
      const text = row[column] ?? '';
      if (text.endsWith('%') !== percent) return null;
      const parsed = number(text.replace(/\s*%$/, ''), lang);
      if (parsed === null) return null;
      values.push({ label: row[0] ?? '', text, number: parsed });
    }
    measures.push({ name, values });
  }
  return { places, measures, tableLabel: headings.join(' · ') };
}
