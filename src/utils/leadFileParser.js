/**
 * Zero-dependency CSV & Excel (.xlsx) business lead parser for DAKH Sales Hub.
 * Auto-maps flexible headers and detects in-file duplicates before upload.
 */

function normalizeHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_');
}

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

export function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  return rows;
}

async function inflateRaw(uint8) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(uint8);
  writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new TextDecoder('utf-8').decode(ab);
}

/**
 * Minimal ZIP reader for .xlsx files (reads sharedStrings.xml & sheet1.xml).
 */
async function readXlsxEntries(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD: 0x06054b50)
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Invalid .xlsx file format.');

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdCount = view.getUint16(eocdOffset + 10, true);
  const files = new Map();

  let ptr = cdOffset;
  for (let i = 0; i < cdCount; i += 1) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const fileName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));

    if (fileName === 'xl/sharedStrings.xml' || fileName === 'xl/worksheets/sheet1.xml') {
      const lNameLen = view.getUint16(localOffset + 26, true);
      const lExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);
      const xmlText = method === 8 ? await inflateRaw(slice) : decoder.decode(slice);
      files.set(fileName, xmlText);
    }

    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return files;
}

function colRefToIndex(ref) {
  const letters = (ref || '').replace(/[^A-Z]/gi, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

async function parseXlsxBuffer(arrayBuffer) {
  const files = await readXlsxEntries(arrayBuffer);
  const sheetXml = files.get('xl/worksheets/sheet1.xml');
  if (!sheetXml) throw new Error('Could not read first worksheet from Excel file.');

  const parser = new DOMParser();
  const sharedStrings = [];
  const ssXml = files.get('xl/sharedStrings.xml');
  if (ssXml) {
    const ssDoc = parser.parseFromString(ssXml, 'application/xml');
    const siNodes = ssDoc.getElementsByTagName('si');
    for (let i = 0; i < siNodes.length; i += 1) {
      sharedStrings.push(siNodes[i].textContent || '');
    }
  }

  const doc = parser.parseFromString(sheetXml, 'application/xml');
  const rowNodes = doc.getElementsByTagName('row');
  const rows = [];

  for (let r = 0; r < rowNodes.length; r += 1) {
    const cells = rowNodes[r].getElementsByTagName('c');
    const outRow = [];
    for (let c = 0; c < cells.length; c += 1) {
      const cell = cells[c];
      const ref = cell.getAttribute('r') || '';
      const colIdx = ref ? colRefToIndex(ref) : c;
      const type = cell.getAttribute('t');
      let val;

      if (type === 's') {
        const idx = Number(cell.getElementsByTagName('v')[0]?.textContent || 0);
        val = sharedStrings[idx] || '';
      } else if (type === 'inlineStr') {
        val = cell.textContent || '';
      } else {
        val = cell.getElementsByTagName('v')[0]?.textContent || '';
      }

      outRow[colIdx] = String(val).trim();
    }
    if (outRow.some((v) => v && v.trim() !== '')) {
      rows.push(outRow.map((v) => v || ''));
    }
  }

  return rows;
}

function mapRowToLead(headers, values) {
  const get = (...keys) => {
    for (const k of keys) {
      const idx = headers.indexOf(k);
      if (idx >= 0 && values[idx]) return String(values[idx]).trim();
    }
    return '';
  };

  return {
    businessName: get('business_name', 'client_name', 'company_name', 'name', 'business'),
    businessType: get('business_type', 'category', 'type', 'industry'),
    address: get('address', 'street_address', 'full_address'),
    location: get('location', 'city', 'area', 'region'),
    phone: get('phone', 'phone_number', 'mobile', 'mobile_number', 'contact', 'number'),
    email: get('email', 'gmail', 'email_address'),
    website: get('website', 'url', 'website_url'),
    suggestedApproach: get('suggested_approach', 'approach', 'approach_strategy', 'strategy', 'pitch', 'notes')
  };
}

/**
 * Parses a CSV or Excel (.xlsx) File into preview-ready lead objects with duplicate validation.
 */
export async function parseLeadUploadFile(file, existingPhonesSet = new Set()) {
  const name = String(file?.name || '');
  const lower = name.toLowerCase();

  let rawRows;
  if (lower.endsWith('.xlsx')) {
    const ab = await file.arrayBuffer();
    rawRows = await parseXlsxBuffer(ab);
  } else if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    rawRows = parseCsvText(text);
  } else {
    throw new Error('Please upload a .csv or .xlsx Excel file.');
  }

  if (rawRows.length < 2) {
    throw new Error('File must contain a header row and at least one business lead row.');
  }

  const headers = rawRows[0].map(normalizeHeader);
  const seenInFile = new Set();
  const parsed = [];

  for (let i = 1; i < rawRows.length; i += 1) {
    const lead = mapRowToLead(headers, rawRows[i]);
    const phoneNorm = normalizePhone(lead.phone);
    const missingRequired = !lead.businessName || (!phoneNorm && !lead.email);
    let duplicateReason = null;

    if (phoneNorm) {
      if (existingPhonesSet.has(phoneNorm)) duplicateReason = 'Exists in Sales Hub';
      else if (seenInFile.has(phoneNorm)) duplicateReason = 'Duplicate in file';
      seenInFile.add(phoneNorm);
    }

    parsed.push({
      ...lead,
      phoneNorm,
      rowNumber: i + 1,
      isValid: !missingRequired && !duplicateReason,
      issue: missingRequired ? 'Missing Business Name or Phone/Email' : duplicateReason
    });
  }

  return {
    fileName: name,
    totalRows: parsed.length,
    validCount: parsed.filter((r) => r.isValid).length,
    duplicateCount: parsed.filter((r) => r.issue && r.issue.includes('Duplicate') || r.issue === 'Exists in Sales Hub').length,
    invalidCount: parsed.filter((r) => r.issue === 'Missing Business Name or Phone/Email').length,
    rows: parsed
  };
}
