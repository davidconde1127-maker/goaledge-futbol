/**
 * Lightweight RFC-4180 CSV parser and date normalizer for football-data.co.uk CSVs.
 */

export function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

export function parseCsv(text, keepColumns = null) {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const keepIndices = [];
  for (let j = 0; j < headers.length; j += 1) {
    if (!keepColumns || keepColumns.has(headers[j])) {
      keepIndices.push(j);
    }
  }
  const rows = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const values = parseCsvLine(line);
    const row = {};
    for (const j of keepIndices) {
      row[headers[j]] = values[j] !== undefined ? values[j] : '';
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Normalizes DD/MM/YY, DD/MM/YYYY, or YYYY-MM-DD into sortable YYYYMMDD number.
 */
export function parseMatchDateNum(raw) {
  if (!raw) return 0;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Number(s.replaceAll('-', ''));
  }
  const parts = s.split('/');
  if (parts.length === 3) {
    const dd = parts[0].padStart(2, '0');
    const mm = parts[1].padStart(2, '0');
    const yy = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
    return Number(`${yy}${mm}${dd}`) || 0;
  }
  return 0;
}
