const zlib = require('zlib');
const { promisify } = require('util');
const { uploadError } = require('./import-errors');
const {
  IMPORT_MAX_UNZIPPED_BYTES,
  IMPORT_MAX_ZIP_ENTRIES,
  IMPORT_MAX_SHEET_CELLS,
} = require('../constants/employee-import.constants');

const inflateRaw = promisify(zlib.inflateRaw);

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const END_SIZE = 22;

const corrupt = () => uploadError('The .xlsx file is corrupt or is not a valid Excel workbook');
const tooLarge = () => uploadError('The .xlsx file is too large or too complex to import', 413);

function isZip(buffer) {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === LOCAL_SIG;
}

function findEnd(buffer) {
  const lowest = Math.max(0, buffer.length - END_SIZE - 0xffff);
  for (let offset = buffer.length - END_SIZE; offset >= lowest; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_SIG) {
      return offset;
    }
  }
  throw corrupt();
}

function readCentralDirectory(buffer) {
  const end = findEnd(buffer);
  const count = buffer.readUInt16LE(end + 10);
  const size = buffer.readUInt32LE(end + 12);
  const start = buffer.readUInt32LE(end + 16);
  // ZIP64 and prepended data are never needed for a small workbook.
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || start + size !== end) {
    throw corrupt();
  }
  if (count > IMPORT_MAX_ZIP_ENTRIES) {
    throw tooLarge();
  }

  const entries = [];
  const names = new Set();
  let offset = start;
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== CENTRAL_SIG) {
      throw corrupt();
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20);
    const uncompressed = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const next = offset + 46 + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    if (next > end || flags & 1 || (method !== 0 && method !== 8)) {
      throw corrupt();
    }
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (names.has(name)) {
      throw corrupt();
    }
    names.add(name);
    total += uncompressed;
    if (total > IMPORT_MAX_UNZIPPED_BYTES) {
      throw tooLarge();
    }
    entries.push({ name, method, compressed, uncompressed, local });
    offset = next;
  }
  if (offset !== end) {
    throw corrupt();
  }
  return { entries, start };
}

async function inflateEntry(buffer, entry, limit) {
  const { local, compressed, uncompressed, method } = entry;
  if (local + 30 > limit || buffer.readUInt32LE(local) !== LOCAL_SIG) {
    throw corrupt();
  }
  const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
  if (dataStart + compressed > limit) {
    throw corrupt();
  }
  const data = buffer.subarray(dataStart, dataStart + compressed);
  let output = data;
  if (method === 8) {
    try {
      // Declared sizes can lie, so inflation stops one byte past the declared size.
      output = await inflateRaw(data, { maxOutputLength: uncompressed + 1 });
    } catch (error) {
      throw error.code === 'ERR_BUFFER_TOO_LARGE' ? tooLarge() : corrupt();
    }
  }
  if (output.length !== uncompressed) {
    throw corrupt();
  }
  return output;
}

function countMatches(text, pattern, max) {
  let count = 0;
  pattern.lastIndex = 0;
  while (pattern.exec(text)) {
    count += 1;
    if (count > max) {
      break;
    }
  }
  return count;
}

async function assertSafeXlsx(buffer) {
  if (!isZip(buffer)) {
    throw corrupt();
  }
  const { entries, start } = readCentralDirectory(buffer);
  const names = new Set(entries.map((entry) => entry.name));
  if (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) {
    throw corrupt();
  }

  let cells = 0;
  for (const entry of entries) {
    const content = await inflateEntry(buffer, entry, start);
    // Same unanchored pattern ExcelJS uses to recognise a worksheet.
    if (/xl\/worksheets\/sheet(\d+)[.]xml/.test(entry.name)) {
      const xml = content.toString('utf8');
      cells += countMatches(xml, /<(?:\w+:)?(?:c|row|hyperlink)[\s>/]/g, IMPORT_MAX_SHEET_CELLS - cells);
      if (cells > IMPORT_MAX_SHEET_CELLS) {
        throw tooLarge();
      }
    }
  }
}

module.exports = { assertSafeXlsx, isZip };
