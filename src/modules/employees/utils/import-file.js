const path = require('path');
const ExcelJS = require('exceljs');
const { ValidationError } = require('../../../common/errors/AppError');
const { EMPLOYMENT_TYPES } = require('../constants/employees.constants');
const {
  IMPORT_MAX_ROWS,
  IMPORT_MAX_COLUMNS,
  IMPORT_COLUMNS,
  IMPORT_OPTIONAL_COLUMNS,
  IMPORT_HEADER_ALIASES,
  IMPORT_EXAMPLE_ROW,
  XLSX_MIME,
  CSV_MIME,
} = require('../constants/employee-import.constants');
const { assertSafeXlsx, isZip } = require('./xlsx-guard');
const { uploadError, fileError } = require('./import-errors');

const normalizeHeader = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');

const HEADER_LOOKUP = new Map();
for (const column of IMPORT_COLUMNS) {
  for (const alias of [column, ...(IMPORT_HEADER_ALIASES[column] || [])]) {
    HEADER_LOOKUP.set(normalizeHeader(alias), column);
  }
}

// Only cell values matter. Skipping these also avoids expanding huge ranges.
const IGNORED_NODES = [
  'sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'autoFilter', 'mergeCells', 'rowBreaks',
  'pageMargins', 'dataValidations', 'pageSetup', 'headerFooter', 'printOptions', 'picture', 'drawing',
  'sheetProtection', 'tableParts', 'conditionalFormatting', 'extLst',
];

const tooManyRows = () => fileError(`A file can contain at most ${IMPORT_MAX_ROWS} employee rows`);

function mapHeaders(headerRow) {
  const columns = new Map();
  const seen = new Set();
  const errors = [];
  for (const [index, cell] of headerRow.cells) {
    const label = cell.text.slice(0, 60);
    const column = HEADER_LOOKUP.get(normalizeHeader(cell.text));
    if (!column) {
      errors.push({ row: headerRow.number, field: null, message: `Unknown column '${label}'` });
    } else if (seen.has(column)) {
      errors.push({ row: headerRow.number, field: column, message: `Column '${column}' appears more than once` });
    } else {
      seen.add(column);
      columns.set(index, column);
    }
  }
  for (const column of IMPORT_COLUMNS) {
    if (!seen.has(column) && !IMPORT_OPTIONAL_COLUMNS.includes(column)) {
      errors.push({ row: headerRow.number, field: column, message: `Missing required column '${column}'` });
    }
  }
  if (errors.length > 0) {
    throw new ValidationError('The header row is invalid', { totalRows: 0, errorCount: errors.length, errors });
  }
  return columns;
}

/** Collects non-blank rows; the first one is the header. */
function createCollector() {
  let columns = null;
  const rows = [];
  return {
    add(number, cells) {
      if (cells.size === 0) {
        return;
      }
      if (cells.size > IMPORT_MAX_COLUMNS) {
        throw fileError(`A row can contain at most ${IMPORT_MAX_COLUMNS} filled columns`, { row: number });
      }
      if (!columns) {
        columns = mapHeaders({ number, cells });
        return;
      }
      if (rows.length >= IMPORT_MAX_ROWS) {
        throw tooManyRows();
      }
      const values = {};
      const errors = [];
      for (const [index, cell] of cells) {
        const column = columns.get(index);
        if (!column) {
          errors.push({ field: null, message: `Column ${index + 1} has a value but no header` });
        } else if (cell.error) {
          errors.push({ field: column, message: cell.error });
        } else {
          values[column] = cell;
        }
      }
      rows.push({ row: number, values, errors });
    },
    finish() {
      if (!columns) {
        throw fileError('The file has no header row');
      }
      if (rows.length === 0) {
        throw fileError('The file has no employee rows');
      }
      return rows;
    },
  };
}

function decodeCsv(buffer) {
  const invalid = () => uploadError('The .csv file must be plain UTF-8 text');
  if (isZip(buffer) || buffer.subarray(0, 5).toString('latin1') === '%PDF-') {
    throw invalid();
  }
  let text;
  try {
    // TextDecoder drops a leading byte order mark.
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw invalid();
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    throw invalid();
  }
  return text;
}

function detectDelimiter(text) {
  const header = text.split(/\r\n|\n|\r/).find((line) => line.trim()) || '';
  const count = (char) => header.split(char).length - 1;
  return count(';') > count(',') ? ';' : ',';
}

function parseCsv(buffer) {
  const text = decodeCsv(buffer);
  const delimiter = detectDelimiter(text);
  const collector = createCollector();
  let cells = new Map();
  let field = '';
  let index = 0;
  let line = 1;
  let rowStart = 1;
  let quoted = false;

  const endField = () => {
    const value = field.trim();
    if (value) {
      cells.set(index, { text: value });
    }
    field = '';
    index += 1;
  };
  const endRow = () => {
    endField();
    collector.add(rowStart, cells);
    cells = new Map();
    index = 0;
    rowStart = line;
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const newline = char === '\n' || char === '\r';
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        if (newline && !(char === '\r' && text[i + 1] === '\n')) {
          line += 1;
        }
        field += char;
      }
    } else if (char === '"' && field.trim() === '') {
      field = '';
      quoted = true;
    } else if (char === delimiter) {
      endField();
    } else if (newline) {
      if (char === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      line += 1;
      endRow();
    } else {
      field += char;
    }
  }
  if (quoted) {
    throw uploadError(`The .csv file has an unclosed quote in the row starting on line ${rowStart}`);
  }
  endRow();
  return collector.finish();
}

function numberText(value, numFmt) {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  if (Number.isInteger(value)) {
    const digits = BigInt(value).toString();
    // Keep leading zeros that Excel only shows through a format such as 00000.
    return /^0{2,30}$/.test(numFmt || '') ? digits.padStart(numFmt.length, '0') : digits;
  }
  return String(value);
}

/** Returns { text, number? } or { text, error }, or null for an empty cell. */
function readCell(value, numFmt) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    const text = value.trim();
    return text ? { text } : null;
  }
  if (typeof value === 'number') {
    return { text: numberText(value, numFmt), number: value };
  }
  if (typeof value === 'boolean') {
    return { text: value ? 'TRUE' : 'FALSE' };
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return { text: '', error: 'Cell contains an invalid date' };
    }
    // Round to the nearest second so 23:59:59.999 from float error stays on the right day.
    const rounded = new Date(Math.round(value.getTime() / 1000) * 1000);
    return { text: rounded.toISOString().slice(0, 10) };
  }
  if (Array.isArray(value.richText)) {
    return readCell(value.richText.map((part) => part.text || '').join(''));
  }
  if (value.error) {
    return { text: '', error: `Cell contains the Excel error ${value.error}` };
  }
  if (value.formula !== undefined || value.sharedFormula !== undefined) {
    if (value.result === undefined || value.result === null) {
      return { text: '', error: 'Formula has no saved result. Recalculate in Excel or paste values only' };
    }
    return readCell(value.result, numFmt);
  }
  if (value.hyperlink !== undefined) {
    return readCell(value.text) || readCell(String(value.hyperlink).replace(/^mailto:/i, ''));
  }
  return { text: '', error: 'Unsupported cell value' };
}

async function parseXlsx(buffer) {
  await assertSafeXlsx(buffer);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer, { ignoreNodes: IGNORED_NODES });
  } catch {
    throw uploadError('The .xlsx file is corrupt or is not a valid Excel workbook');
  }
  const sheet = workbook.worksheets.find((item) => !item.state || item.state === 'visible');
  if (!sheet) {
    throw fileError('The workbook has no visible worksheet');
  }

  const collector = createCollector();
  sheet.eachRow({ includeEmpty: false }, (row, number) => {
    const cells = new Map();
    row.eachCell({ includeEmpty: false }, (cell, column) => {
      const value = readCell(cell.value, cell.numFmt);
      if (value) {
        cells.set(column - 1, value);
      }
    });
    collector.add(number, cells);
  });
  return { rows: collector.finish(), date1904: Boolean(workbook.properties?.date1904) };
}

async function parseImportFile(file) {
  const extension = path.extname(file.originalname || '').toLowerCase();
  if (extension === '.xlsx') {
    return parseXlsx(file.buffer);
  }
  if (extension === '.csv') {
    return { rows: parseCsv(file.buffer), date1904: false };
  }
  throw uploadError('Only .xlsx and .csv files are supported', 415);
}

async function buildTemplate(format) {
  const example = IMPORT_COLUMNS.map((column) => IMPORT_EXAMPLE_ROW[column]);
  const filename = `employee-import-template.${format}`;
  if (format === 'csv') {
    return {
      filename,
      contentType: CSV_MIME,
      content: Buffer.from(`\uFEFF${IMPORT_COLUMNS.join(',')}\r\n${example.join(',')}\r\n`, 'utf8'),
    };
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Employees', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = IMPORT_COLUMNS.map((column) => ({
    header: column,
    key: column,
    width: Math.max(column.length + 4, 22),
    // Text format keeps phone numbers and codes exactly as typed.
    style: { numFmt: column === 'dateOfJoining' ? 'yyyy-mm-dd' : '@' },
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.addRow(example);
  const typeColumn = sheet.getColumn('employmentType').letter;
  sheet.dataValidations.add(`${typeColumn}2:${typeColumn}${IMPORT_MAX_ROWS + 1}`, {
    type: 'list',
    allowBlank: false,
    formulae: [`"${EMPLOYMENT_TYPES.join(',')}"`],
  });
  return { filename, contentType: XLSX_MIME, content: Buffer.from(await workbook.xlsx.writeBuffer()) };
}

module.exports = { parseImportFile, buildTemplate };
