/**
 * Ekstraktor Teks CV & Dokumen (Pure Node.js + pdfjs-dist)
 * Mendukung PDF (teks modern via pdfjs-dist & fallback stream parser), DOCX, TXT, dan HTML.
 * Juga mendukung ekstraksi gambar tertanam dari PDF hasil scan dan deteksi file rusak/berpassword.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { PNG } = require('pngjs');

class PdfReadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PdfReadError';
    this.code = code;
  }
}

let pdfjsPromise = null;
async function getPdfJs() {
  if (!pdfjsPromise) {
    const pdfjsPath = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs');
    pdfjsPromise = import(pathToFileURL(pdfjsPath).href);
  }
  return pdfjsPromise;
}

function normalizeMultilineText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function decodePdfLiteralString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += ' ';
    else if (next === 't') out += ' ';
    else if (next === 'b' || next === 'f') out += '';
    else if (next === '(' || next === ')' || next === '\\') out += next;
    else if (/[0-7]/.test(next)) {
      let oct = next;
      for (let k = 0; k < 2 && /[0-7]/.test(raw[i + 1] || ''); k++) {
        oct += raw[++i];
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next === '\r' || next === '\n') {
      if (next === '\r' && raw[i + 1] === '\n') i++;
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? clean + '0' : clean;
  const buf = Buffer.from(padded, 'hex');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let text = '';
    for (let i = 2; i + 1 < buf.length; i += 2) {
      const code = (buf[i] << 8) | buf[i + 1];
      if (code >= 32 || code === 10 || code === 13) {
        text += String.fromCharCode(code);
      }
    }
    return text;
  }
  return buf.toString('latin1');
}

function extractTextFromPdfStreamContent(content) {
  const lines = [];
  const btEtBlocks = content.match(/BT[\s\S]*?ET/g) || [content];

  for (const block of btEtBlocks) {
    const subLines = block.split(/(?:\bT\*|\b(?:Td|TD|Tm)\b)/);
    for (const sub of subLines) {
      const chunks = [];
      const opRegex = /(\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]+>)\s*Tj|\[((?:[^\[\]]|\((?:\\.|[^\\()])*\))*)\]\s*TJ/g;
      let m;
      while ((m = opRegex.exec(sub)) !== null) {
        if (m[1]) {
          const token = m[1];
          const decoded = token.startsWith('(')
            ? decodePdfLiteralString(token.slice(1, -1))
            : decodePdfHexString(token.slice(1, -1));
          if (decoded.trim()) chunks.push(decoded);
        } else if (m[2]) {
          const inner = m[2];
          const partRegex = /(\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]+>)/g;
          let p;
          let line = '';
          while ((p = partRegex.exec(inner)) !== null) {
            const token = p[1];
            line += token.startsWith('(')
              ? decodePdfLiteralString(token.slice(1, -1))
              : decodePdfHexString(token.slice(1, -1));
          }
          if (line.trim()) chunks.push(line);
        }
      }
      if (chunks.length) {
        lines.push(chunks.join(' '));
      }
    }
  }

  return normalizeMultilineText(lines.join('\n'));
}

function extractTextFromPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  const rawLatin1 = buffer.toString('latin1');
  if (!rawLatin1.includes('%PDF')) return '';

  const texts = [];
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  let match;

  while ((match = streamRegex.exec(rawLatin1)) !== null) {
    const dict = match[1];
    const bodyStr = match[2];
    if (/\/Image|\/Subtype\s*\/Image/i.test(dict)) continue;

    let decodedStream = null;
    if (/\/FlateDecode/i.test(dict)) {
      const rawBytes = Buffer.from(bodyStr, 'latin1');
      try {
        decodedStream = zlib.inflateSync(rawBytes).toString('latin1');
      } catch {
        try {
          decodedStream = zlib.inflateRawSync(rawBytes).toString('latin1');
        } catch {
          decodedStream = null;
        }
      }
    } else {
      decodedStream = bodyStr;
    }

    if (decodedStream) {
      const extracted = extractTextFromPdfStreamContent(decodedStream);
      if (extracted) texts.push(extracted);
    }
  }

  if (texts.length === 0) {
    const direct = extractTextFromPdfStreamContent(rawLatin1);
    if (direct) texts.push(direct);
  }

  return normalizeMultilineText(texts.join('\n'));
}

function groupPdfJsTextItemsToLines(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const rows = [];
  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const str = item.str;
    if (!str.trim() && !item.hasEOL) continue;

    const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const x = Number(tr[4]) || 0;
    const y = Number(tr[5]) || 0;

    let row = rows.find(r => Math.abs(r.y - y) <= 4.5);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    if (str) {
      row.parts.push({ x, str, w: Number(item.width) || 0 });
    }
  }

  rows.sort((a, b) => b.y - a.y);
  const lines = [];
  for (const row of rows) {
    row.parts.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd = null;
    for (const p of row.parts) {
      if (prevEnd !== null) {
        const gap = p.x - prevEnd;
        if (gap > 22 && !line.endsWith('  ')) line += '  ';
        else if (gap > 2 && !line.endsWith(' ') && !p.str.startsWith(' ')) line += ' ';
      }
      line += p.str;
      prevEnd = p.x + p.w;
    }
    if (line.trim()) lines.push(line.trim());
  }
  return lines.join('\n');
}

/**
 * Ekstrak teks dan metadata halaman PDF secara async menggunakan pdfjs-dist.
 * Melempar PdfReadError('FILE_CORRUPT') jika file kosong, rusak, atau terproteksi password.
 */
async function extractPdfDetailsAsync(buffer, { startPage = 1, endPage = 12 } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new PdfReadError('FILE_CORRUPT', 'File tidak dapat dibuka / rusak / terproteksi password');
  }
  const head = buffer.slice(0, 1024).toString('latin1');
  if (!head.includes('%PDF')) {
    throw new PdfReadError('FILE_CORRUPT', 'File tidak dapat dibuka / rusak / terproteksi password');
  }

  let doc;
  try {
    const pdfjs = await getPdfJs();
    const pkgRoot = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist');
    const cMapUrl = pathToFileURL(path.join(pkgRoot, 'cmaps') + path.sep).href;
    const standardFontDataUrl = pathToFileURL(path.join(pkgRoot, 'standard_fonts') + path.sep).href;

    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl,
      cMapPacked: true,
      standardFontDataUrl,
      useSystemFonts: true,
      verbosity: 0
    });
    doc = await loadingTask.promise;
    const numPages = doc.numPages || 0;
    const safeStart = Math.max(1, Math.min(startPage, Math.max(1, numPages)));
    const safeEnd = Math.max(safeStart, Math.min(endPage, numPages));
    const pageTexts = [];
    for (let p = safeStart; p <= safeEnd; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const pageStr = groupPdfJsTextItemsToLines(tc.items);
      if (pageStr) pageTexts.push(pageStr);
    }
    const text = normalizeMultilineText(pageTexts.join('\n'));
    return { text, numPages, startPage: safeStart, endPage: safeEnd };
  } catch (err) {
    const errName = String(err && err.name || '');
    const errMsg = String(err && err.message || '');
    if (errName === 'PasswordException' || /password/i.test(errMsg)) {
      throw new PdfReadError('FILE_CORRUPT', 'File tidak dapat dibuka / rusak / terproteksi password');
    }
    // Coba fallback stream parser untuk PDF ringan tanpa xref lengkap
    const fallbackText = extractTextFromPdfBuffer(buffer);
    if (fallbackText) {
      return { text: fallbackText, numPages: 1, startPage: 1, endPage: 1 };
    }
    const embeddedCheck = extractEmbeddedImagesFromPdfBuffer(buffer, 1);
    if (embeddedCheck.length > 0) {
      return { text: '', numPages: embeddedCheck.length, startPage: 1, endPage: embeddedCheck.length };
    }
    throw new PdfReadError('FILE_CORRUPT', 'File tidak dapat dibuka / rusak / terproteksi password');
  } finally {
    if (doc && typeof doc.destroy === 'function') {
      await doc.destroy().catch(() => {});
    } else if (doc && typeof doc.cleanup === 'function') {
      await doc.cleanup().catch(() => {});
    }
  }
}

async function extractTextFromPdfBufferAsync(buffer, maxPages = 12) {
  try {
    const details = await extractPdfDetailsAsync(buffer, { startPage: 1, endPage: maxPages });
    return details.text;
  } catch {
    return extractTextFromPdfBuffer(buffer);
  }
}

function unfilterPngRows(raw, width, height, bpp) {
  const rowBytes = width * bpp;
  if (raw.length < height * (rowBytes + 1)) return null;
  const out = Buffer.alloc(height * rowBytes);

  for (let y = 0; y < height; y++) {
    const srcOff = y * (rowBytes + 1);
    const dstOff = y * rowBytes;
    const filter = raw[srcOff];
    for (let x = 0; x < rowBytes; x++) {
      const val = raw[srcOff + 1 + x];
      const a = x >= bpp ? out[dstOff + x - bpp] : 0;
      const b = y > 0 ? out[dstOff - rowBytes + x] : 0;
      const c = (x >= bpp && y > 0) ? out[dstOff - rowBytes + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        recon = (val + pr) & 0xff;
      }
      out[dstOff + x] = recon;
    }
  }
  return out;
}

function extractEmbeddedImagesFromPdfBuffer(buffer, maxImages = 6) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return [];
  const rawLatin1 = buffer.toString('latin1');
  if (!rawLatin1.includes('%PDF')) return [];

  const images = [];
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  let match;

  while ((match = streamRegex.exec(rawLatin1)) !== null && images.length < maxImages) {
    const dict = match[1];
    const bodyStr = match[2];
    if (!/\/Subtype\s*\/Image\b/i.test(dict)) continue;

    const wMatch = dict.match(/\/Width\s+(\d+)/i);
    const hMatch = dict.match(/\/Height\s+(\d+)/i);
    const width = wMatch ? parseInt(wMatch[1], 10) : 0;
    const height = hMatch ? parseInt(hMatch[1], 10) : 0;
    if (width && height && (width < 180 || height < 180)) continue;

    const rawBytes = Buffer.from(bodyStr, 'latin1');

    if (/\/DCTDecode\b/i.test(dict) && !/\/FlateDecode\b/i.test(dict)) {
      if (rawBytes.length > 2000) {
        images.push({ ext: '.jpg', mimetype: 'image/jpeg', buffer: rawBytes, width, height });
      }
      continue;
    }

    if (/\/FlateDecode\b/i.test(dict) && width > 0 && height > 0 && width <= 6000 && height <= 8000) {
      try {
        let inflated;
        try {
          inflated = zlib.inflateSync(rawBytes);
        } catch {
          inflated = zlib.inflateRawSync(rawBytes);
        }

        const isGray = /\/DeviceGray\b/i.test(dict);
        const isRgb = /\/DeviceRGB\b/i.test(dict) || !isGray;
        const bpcMatch = dict.match(/\/BitsPerComponent\s+(\d+)/i);
        const bpc = bpcMatch ? parseInt(bpcMatch[1], 10) : 8;
        if (bpc !== 8) continue;

        const channels = isGray ? 1 : (isRgb ? 3 : 0);
        if (!channels) continue;

        const predMatch = dict.match(/\/Predictor\s+(\d+)/i);
        const predictor = predMatch ? parseInt(predMatch[1], 10) : 1;
        let pixels = inflated;
        if (predictor >= 10 && inflated.length >= height * (width * channels + 1)) {
          pixels = unfilterPngRows(inflated, width, height, channels);
          if (!pixels) continue;
        }
        if (pixels.length < width * height * channels) continue;

        const png = new PNG({ width, height });
        for (let i = 0, p = 0; i < width * height; i++, p += channels) {
          const dst = i * 4;
          if (channels === 1) {
            const g = pixels[p];
            png.data[dst] = g;
            png.data[dst + 1] = g;
            png.data[dst + 2] = g;
            png.data[dst + 3] = 255;
          } else {
            png.data[dst] = pixels[p];
            png.data[dst + 1] = pixels[p + 1];
            png.data[dst + 2] = pixels[p + 2];
            png.data[dst + 3] = 255;
          }
        }
        const pngBuf = PNG.sync.write(png);
        images.push({ ext: '.png', mimetype: 'image/png', buffer: pngBuf, width, height });
      } catch {
        // Lewati stream gambar yang tidak didukung
      }
    }
  }

  return images;
}

function extractTextFromDocxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 30) return '';
  let offset = 0;
  while (offset + 30 < buffer.length) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) {
      offset++;
      continue;
    }
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + fileNameLen + extraLen;
    const fileName = buffer.slice(nameStart, nameStart + fileNameLen).toString('utf8');

    if (fileName === 'word/document.xml' && compressedSize > 0 && dataStart + compressedSize <= buffer.length) {
      const payload = buffer.slice(dataStart, dataStart + compressedSize);
      try {
        const xml = compressionMethod === 8
          ? zlib.inflateRawSync(payload).toString('utf8')
          : payload.toString('utf8');
        return normalizeMultilineText(
          xml
            .replace(/<w:p[^>]*>/g, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
        );
      } catch {
        return '';
      }
    }
    offset = dataStart + Math.max(1, compressedSize);
  }
  return '';
}

function extractTextFromBuffer(buffer, fileName = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  const lower = String(fileName || '').toLowerCase();

  try {
    if (lower.endsWith('.pdf') || buffer.slice(0, 5).toString('latin1') === '%PDF-') {
      return extractTextFromPdfBuffer(buffer);
    }
    if (lower.endsWith('.docx')) {
      return extractTextFromDocxBuffer(buffer);
    }
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      return normalizeMultilineText(
        buffer.toString('utf8')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
      );
    }
    if (lower.endsWith('.txt')) {
      return normalizeMultilineText(buffer.toString('utf8'));
    }
  } catch {
    return '';
  }

  return '';
}

function extractTextFromFilePath(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return '';
    const buf = fs.readFileSync(filePath);
    return extractTextFromBuffer(buf, path.basename(filePath));
  } catch {
    return '';
  }
}

async function extractTextFromFilePathAsync(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return '';
    const buf = fs.readFileSync(filePath);
    const lower = path.basename(filePath).toLowerCase();
    if (lower.endsWith('.pdf') || buf.slice(0, 5).toString('latin1') === '%PDF-') {
      return await extractTextFromPdfBufferAsync(buf);
    }
    return extractTextFromBuffer(buf, path.basename(filePath));
  } catch {
    return '';
  }
}

module.exports = {
  PdfReadError,
  extractTextFromBuffer,
  extractTextFromFilePath,
  extractTextFromFilePathAsync,
  extractPdfDetailsAsync,
  extractTextFromPdfBuffer,
  extractTextFromPdfBufferAsync,
  extractEmbeddedImagesFromPdfBuffer,
  groupPdfJsTextItemsToLines,
  normalizeMultilineText
};
