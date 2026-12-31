const fs = require('fs');
const os = require('os');
const path = require('path');
const { PNG } = require('pngjs');
const {
  PdfReadError,
  extractPdfDetailsAsync,
  extractEmbeddedImagesFromPdfBuffer,
  normalizeMultilineText
} = require('./pdfExtractor');

class ScanServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ScanServiceError';
    this.code = code;
  }
}

const MONTHS_ID = {
  januari: '01', jan: '01', january: '01',
  februari: '02', feb: '02', febuari: '02', pebruari: '02', february: '02',
  maret: '03', mar: '03', march: '03',
  april: '04', apr: '04',
  mei: '05', may: '05',
  juni: '06', jun: '06', june: '06',
  juli: '07', jul: '07', july: '07',
  agustus: '08', agt: '08', agst: '08', agust: '08', agus: '08', aug: '08', august: '08',
  september: '09', sep: '09', sept: '09',
  oktober: '10', okt: '10', oct: '10', october: '10',
  november: '11', nov: '11', nop: '11', nopember: '11',
  desember: '12', des: '12', dec: '12', december: '12'
};

function cleanValue(val) {
  if (val === null || val === undefined) return '';
  const s = String(val)
    .replace(/^[\s:;=!.\-–—]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(?:null|undefined|n\/a|-)$/i.test(s)) return '';
  return s;
}

function normalizeTextForCompare(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[.,;:/\-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fixOcrDigits(str) {
  return String(str || '')
    .replace(/[OoQD]/g, '0')
    .replace(/[Il|!]/g, '1')
    .replace(/[Zz]/g, '2')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');
}

function normalizeMonthToken(rawMonth) {
  const m = String(rawMonth || '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/[^a-z]/g, '');
  if (MONTHS_ID[m]) return MONTHS_ID[m];
  for (const [k, v] of Object.entries(MONTHS_ID)) {
    if (k.length >= 4 && m.startsWith(k.slice(0, 3)) && Math.abs(m.length - k.length) <= 2) {
      return v;
    }
  }
  return '';
}

function isValidCalendarYmd(y, mo, d) {
  if (y < 1940 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === mo && dt.getUTCDate() === d;
}

function parseIndoDateToYmd(raw) {
  const s = String(raw || '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || /^(?:null|undefined|n\/a|-)$/i.test(s)) return '';

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/\b(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})\b/);
  if (m) {
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const d = parseInt(m[3], 10);
    if (isValidCalendarYmd(y, mo, d)) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD-MM-YYYY or DD/MM/YYYY or DD.MM.YYYY
  m = s.match(/\b(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4})\b/);
  if (m) {
    const d = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const y = parseInt(m[3], 10);
    if (isValidCalendarYmd(y, mo, d)) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD MonthName YYYY or DD-MonthName-YYYY
  m = s.match(/\b([0-9OlI]{1,2})[\s\-]+([a-zA-Z01]{3,14})[\s\-]+([0-9OlI]{4})\b/);
  if (m) {
    const d = parseInt(fixOcrDigits(m[1]), 10);
    const mo = normalizeMonthToken(m[2]);
    const y = parseInt(fixOcrDigits(m[3]), 10);
    if (mo && isValidCalendarYmd(y, parseInt(mo, 10), d)) {
      return `${y}-${mo}-${String(d).padStart(2, '0')}`;
    }
  }

  return '';
}

const KNOWN_FIELD_BOUNDARY = /(?:nama\s*(?:lengkap|karyawan|pekerja)?|nik(?:\s*ktp)?|no\.?\s*ktp|nomor\s*(?:ktp|induk)|tempat\s*(?:[,/&]|\s+dan\s+)?(?:tanggal|tgl\.?)?\s*lahir|ttl|tanggal\s*lahir|tgl\.?\s*lahir|jenis\s*kelamin|kelamin|alamat(?:\s*ktp|\s*lengkap|\s*domisili)?|tempat\s*tinggal|no\.?\s*(?:hp|telp|telepon|wa|whatsapp)|tanggal\s*masuk|tgl\.?\s*masuk|mulai\s*bekerja|doj|tanggal\s*mulai|tgl\.?\s*mulai|tanggal\s*berakhir|tgl\.?\s*berakhir|periode\s*(?:kontrak|pkwt)|masa\s*(?:kontrak|perjanjian)|jangka\s*waktu|site\s*unit|bisnis\s*unit|unit\s*bisnis|site\s*bisnis|lokasi\s*(?:penempatan|kerja)|penempatan|departemen|department|divisi|bagian|jabatan|posisi|selanjutnya\s+disebut|pasal\s*\d+)\s*[:;=!]/i;

function preprocessLinesForParsing(rawText) {
  const baseLines = normalizeMultilineText(rawText).split('\n').filter(Boolean);
  const out = [];
  for (const line of baseLines) {
    const splitRe = /\s{2,}(?=(?:nik(?:\s*ktp)?|no\.?\s*ktp|nomor\s*ktp|tempat\s*(?:[,/&]|\s+dan\s+)?(?:tanggal|tgl\.?)?\s*lahir|ttl|tanggal\s*lahir|tgl\.?\s*lahir|jenis\s*kelamin|alamat|no\.?\s*(?:hp|telp|wa)|jabatan|departemen|divisi|bisnis\s*unit|site\s*bisnis)\s*[:;=!])/ig;
    const segments = line.split(splitRe).map(s => s.trim()).filter(Boolean);
    out.push(...segments);
  }
  return out;
}

function stripListMarker(line) {
  return String(line || '')
    .replace(/^\s*(?:\(?[0-9]{1,2}\)?[.):,]?\s+(?=[A-Za-z])|\(?[0-9]{1,2}\)?[.)]\s*(?=[A-Za-z])|[Zz][.)]\s+(?=[A-Za-z])|[a-zA-Z][.)]\s+|[IVX]{1,3}[.)]\s+|[-•*|>]\s+)/, '')
    .trim();
}

function looksLikeNewLabelOrSection(line) {
  const s = stripListMarker(line);
  if (!s) return true;
  if (KNOWN_FIELD_BOUNDARY.test(s)) return true;
  if (/^(?:pasal\s*\d+|pihak\s*(?:pertama|kedua|ke\s*[12]|i{1,2})\b|demikian\s+perjanjian|yang\s+bertanda\s+tangan|bertindak\s+untuk\s+dan\s+atas\s+nama|selanjutnya\s+disebut)/i.test(s)) {
    return true;
  }
  if (/^[A-Za-z\s/().]{2,34}\s*[:;=!]/.test(s)) return true;
  return false;
}

function extractLabeledValue(lines, labelPatterns, { multiline = false, pickLast = false } = {}) {
  const matches = [];
  for (let i = 0; i < lines.length; i++) {
    const cleanLine = stripListMarker(lines[i]);
    for (const pat of labelPatterns) {
      const m = cleanLine.match(pat);
      if (m) {
        let val = cleanValue(m[1] || '');
        if (!val && i + 1 < lines.length) {
          let nextIdx = i + 1;
          let next = cleanValue(stripListMarker(lines[nextIdx]));
          // Jika baris berikutnya hanya tanda pemisah tunggal (":" / "-" / ";"), ambil baris setelahnya
          if (!next && /^[:;=!\-–—]+$/.test(stripListMarker(lines[nextIdx])) && i + 2 < lines.length) {
            nextIdx = i + 2;
            next = cleanValue(stripListMarker(lines[nextIdx]));
          }
          if (next && !looksLikeNewLabelOrSection(next)) {
            val = next;
          }
        }
        if (val && multiline) {
          for (let k = 1; k <= 2 && i + k < lines.length; k++) {
            const cont = stripListMarker(lines[i + k]);
            if (!cont || cont === val || looksLikeNewLabelOrSection(cont)) break;
            if (/^\(?selanjutnya\s+disebut/i.test(cont)) break;
            val = `${val} ${cont}`.replace(/\s+/g, ' ').trim();
          }
        }
        if (val) {
          matches.push(val);
          break;
        }
      }
    }
  }
  if (!matches.length) return '';
  return pickLast ? matches[matches.length - 1] : matches[0];
}

function normalizeGender(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (!s) return '';
  if (/\b(laki|pria|male|lk)\b|^l$/.test(s) || s.includes('laki-laki') || s.includes('laki laki')) {
    return 'Laki-laki';
  }
  if (/\b(perempuan|wanita|female|pr)\b|^p$/.test(s)) {
    return 'Perempuan';
  }
  return '';
}

function extractSecondPartyLines(lines) {
  const p2MarkerRe = /\bpihak\s*(?:ke\s*[-]?\s*)?(?:dua|2|ii)\b/i;
  const p1MarkerRe = /\bpihak\s*(?:ke\s*[-]?\s*)?(?:pertama|satu|1|i)\b/i;
  const disebutP1Re = /(?:selanjutnya|yang(?:\s+selanjutnya)?|untuk\s+selanjutnya)?\s*(?:disebut|selaku)(?:\s+(?:sebagai|dengan))?\s+pihak\s*(?:ke\s*[-]?\s*)?(?:pertama|satu|1|i)\b/i;
  const disebutP2Re = /(?:selanjutnya|yang(?:\s+selanjutnya)?|untuk\s+selanjutnya)?\s*(?:disebut|selaku)(?:\s+(?:sebagai|dengan))?\s+pihak\s*(?:ke\s*[-]?\s*)?(?:dua|2|ii)\b/i;
  const pasalOrBodyRe = /^(?:pasal\s*\d+|bahwa\s+berdasar|demikian\s+perjanjian|atas\s+dasar\s+uraian)/i;

  // Batasi area identitas di atas Pasal 1 agar klausa kontrak tidak mengacaukan deteksi Pihak Kedua
  const bodyStartIdx = lines.findIndex(l => pasalOrBodyRe.test(stripListMarker(l)));
  const headerArea = bodyStartIdx > 0 ? lines.slice(0, bodyStartIdx) : lines;

  // 1. Potong keras semua baris PIHAK PERTAMA jika ada penanda akhir "... disebut PIHAK PERTAMA" (cek 1 baris atau wrap ke baris PIHAK PERTAMA)
  let afterP1Start = 0;
  for (let i = 0; i < headerArea.length; i++) {
    const isDirect = disebutP1Re.test(headerArea[i]);
    const isWrapped = !isDirect && i > 0 && p1MarkerRe.test(headerArea[i]) && !disebutP1Re.test(headerArea[i - 1])
      && disebutP1Re.test(`${headerArea[i - 1]} ${headerArea[i]}`);
    if (isDirect || isWrapped) {
      afterP1Start = i + 1;
    }
  }
  const workLines = afterP1Start > 0
    ? headerArea.slice(afterP1Start)
    : headerArea;

  // 2. Cari kemunculan PIHAK KEDUA yang bukan kalimat pembuka ("antara/oleh/maka PIHAK PERTAMA dan/dengan PIHAK KEDUA")
  const candidateIndices = [];
  for (let i = 0; i < workLines.length; i++) {
    const l = workLines[i];
    if (!p2MarkerRe.test(l)) continue;
    const isIntroBoth = p1MarkerRe.test(l) && /\b(?:antara|oleh|dengan|dan|maka|sepakat)\b/i.test(l);
    if (!isIntroBoth) candidateIndices.push(i);
  }

  if (!candidateIndices.length) {
    // Jika tidak ada marker PIHAK KEDUA tetapi ada 2 blok "Nama", ambil dari blok "Nama" kedua ke bawah
    const nameIndices = [];
    for (let i = 0; i < workLines.length; i++) {
      if (/^[nm]ama(?:\s*lengkap|\s*karyawan|\s*pekerja)?\s*[:;=!\-]/i.test(stripListMarker(workLines[i]))) {
        nameIndices.push(i);
      }
    }
    if (nameIndices.length >= 2) {
      return workLines.slice(nameIndices[nameIndices.length - 1]);
    }
    return workLines;
  }

  let idxP2 = candidateIndices.find(i => {
    const prev = i > 0 ? workLines[i - 1] : '';
    return disebutP2Re.test(workLines[i]) || /selanjutnya\s+disebut/i.test(prev);
  });
  if (idxP2 === undefined) idxP2 = candidateIndices[0];

  const p2Line = workLines[idxP2];
  const prevLine = idxP2 > 0 ? workLines[idxP2 - 1] : '';
  const isTrailingLabel = disebutP2Re.test(p2Line) || /selanjutnya\s+disebut/i.test(prevLine);

  // Jika PIHAK PERTAMA muncul sebagai heading di dalam workLines sebelum idxP2, cari batas blok ke-2
  let localP1Boundary = -1;
  for (let i = 0; i < idxP2; i++) {
    if (p1MarkerRe.test(workLines[i]) && !(p2MarkerRe.test(workLines[i]) && /\b(?:antara|oleh|dengan|dan)\b/i.test(workLines[i]))) {
      localP1Boundary = i;
    }
  }

  if (isTrailingLabel) {
    let start = Math.max(0, idxP2 - 16);
    if (localP1Boundary !== -1) {
      // Jika heading PIHAK PERTAMA ada di atasnya, cari item nomor 2 / Nama terakhir agar Pihak Pertama tidak ikut terbaca
      const sliceAbove = workLines.slice(localP1Boundary + 1, idxP2 + 1);
      const nameRows = [];
      for (let k = 0; k < sliceAbove.length; k++) {
        if (/^[nm]ama(?:\s*lengkap|\s*karyawan|\s*pekerja)?\s*[:;=!\-]/i.test(stripListMarker(sliceAbove[k]))) {
          nameRows.push(k);
        }
      }
      if (nameRows.length >= 2) {
        return sliceAbove.slice(nameRows[nameRows.length - 1]);
      }
      const secondItemIdx = sliceAbove.findIndex((l, k) => k > 0 && /^(?:2\.|II\.|2\)|II\))/i.test(l.trim()));
      if (secondItemIdx > 0) return sliceAbove.slice(secondItemIdx);
      start = localP1Boundary + 1;
    }
    const slice = workLines.slice(start, idxP2 + 1);
    if (slice.length) return slice;
  }

  // Kasus heading "PIHAK KEDUA" di atas identitas karyawan
  const after = workLines.slice(idxP2);
  const stopIdx = after.findIndex((l, i) => i > 0 && (pasalOrBodyRe.test(stripListMarker(l)) || /^pihak\s*(?:pertama|satu)\b/i.test(stripListMarker(l))));
  const downSlice = stopIdx > 0 ? after.slice(0, stopIdx) : after.slice(0, 18);

  const hasIdentityInDown = downSlice.some(l => /\b(?:nama|nik|ktp|alamat|lahir)\b/i.test(l));
  if (!hasIdentityInDown && idxP2 > 0) {
    const start = localP1Boundary !== -1 ? localP1Boundary + 1 : Math.max(0, idxP2 - 16);
    return workLines.slice(start, idxP2 + 1);
  }
  return downSlice;
}

/**
 * Hapus blok identitas PIHAK PERTAMA dari baris dokumen penuh agar fallback tidak pernah
 * salah mengambil Nama/Alamat/NIK Pihak Pertama sebagai data karyawan.
 */
function stripFirstPartyIdentityLines(lines) {
  const p1MarkerRe = /\bpihak\s*(?:ke\s*[-]?\s*)?(?:pertama|satu|1|i)\b/i;
  const disebutP1Re = /(?:selanjutnya|yang(?:\s+selanjutnya)?|untuk\s+selanjutnya)?\s*(?:disebut|selaku)(?:\s+(?:sebagai|dengan))?\s+pihak\s*(?:ke\s*[-]?\s*)?(?:pertama|satu|1|i)\b/i;
  let lastP1End = -1;
  for (let i = 0; i < lines.length; i++) {
    const isDirect = disebutP1Re.test(lines[i]);
    const isWrapped = !isDirect && i > 0 && p1MarkerRe.test(lines[i]) && !disebutP1Re.test(lines[i - 1])
      && disebutP1Re.test(`${lines[i - 1]} ${lines[i]}`);
    if (isDirect || isWrapped) {
      lastP1End = i;
    }
  }
  if (lastP1End !== -1) {
    return lines.slice(lastP1End + 1);
  }
  return lines;
}

function extractNikFromString(raw) {
  const s = String(raw || '');
  if (!s) return '';
  const spaced = s.match(/([0-9OlI]{4}[\s.\-]?[0-9OlI]{4}[\s.\-]?[0-9OlI]{4}[\s.\-]?[0-9OlI]{4})/);
  if (spaced) {
    const digits = fixOcrDigits(spaced[1]).replace(/\D/g, '');
    if (digits.length === 16) return digits;
  }
  const compact = fixOcrDigits(s).replace(/[^\d]/g, ' ').match(/\b\d{8,20}\b/);
  return compact ? compact[0] : '';
}

function extractAddressParts(alamat) {
  const s = String(alamat || '');
  if (!s) return { desaKtp: '', kecamatanKtp: '', kotaKtp: '' };
  const desaMatch = s.match(/\b(?:kel\.?|kelurahan|desa|ds\.?)\s+([A-Za-z0-9\s.'-]{2,40}?)(?=\s*(?:,|kec\.?|kecamatan|kab\.?|kota|$))/i);
  const kecMatch = s.match(/\b(?:kec\.?|kecamatan)\s+([A-Za-z0-9\s.'-]{2,40}?)(?=\s*(?:,|kab\.?|kabupaten|kota|$))/i);
  const kotaMatch = s.match(/\b((?:kota|kabupaten|kab\.?)\s+[A-Za-z0-9\s.'-]{2,40}?)(?=\s*(?:,|prov\.?|provinsi|\d{5}|$))/i);
  return {
    desaKtp: desaMatch ? cleanValue(desaMatch[1]) : '',
    kecamatanKtp: kecMatch ? cleanValue(kecMatch[1]) : '',
    kotaKtp: kotaMatch ? cleanValue(kotaMatch[1].replace(/^kab\.?\s+/i, 'Kabupaten ')) : ''
  };
}

function extractNarrativeContractDates(text) {
  const result = { kontrakMulai: '', kontrakBerakhir: '', doj: '', durasiKontrak: '' };
  const dateTok = '(\\d{1,2}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*\\d{4}|[0-9OlI]{1,2}[\\s\\-]+(?:[a-zA-Z01]{3,14})[\\s\\-]+[0-9OlI]{4}|\\d{4}[-/]\\d{1,2}[-/]\\d{1,2})';

  const rangePatterns = [
    new RegExp(`(?:terhitung|berlaku|dimulai|mulai|jangka\\s*waktu|masa\\s*(?:kontrak|perjanjian|kerja)|periode)[^.\\n]{0,120}?(?:tanggal|tgl\\.?|sejak)?\\s*${dateTok}\\s*(?:sampai\\s+dengan|s\\.?\\/?d\\.?|sd|hingga|sampai|\\-|–|—)\\s*(?:tanggal|tgl\\.?)?\\s*${dateTok}`, 'i'),
    new RegExp(`${dateTok}\\s*(?:sampai\\s+dengan|s\\.?\\/?d\\.?|hingga)\\s*(?:tanggal|tgl\\.?)?\\s*${dateTok}`, 'i')
  ];

  for (const re of rangePatterns) {
    const m = text.match(re);
    if (m) {
      const d1 = parseIndoDateToYmd(m[1]);
      const d2 = parseIndoDateToYmd(m[2]);
      if (d1 && d2) {
        result.kontrakMulai = d1;
        result.kontrakBerakhir = d2;
        break;
      }
    }
  }

  const dojMatch = text.match(new RegExp(`(?:mulai\\s+bekerja|mulai\\s+kerja|tanggal\\s+masuk|tgl\\.?\\s*masuk|mulai\\s+masuk|bergabung(?:\\s+dengan\\s+perusahaan)?|diterima\\s+bekerja|efektif\\s+bekerja|pertama\\s+kali\\s+(?:masuk|bekerja)|aktif\\s+bekerja|terhitung\\s+mulai\\s+tanggal|\\btmt\\b)\\s*(?:sejak|pada|per|terhitung)?\\s*(?:tanggal|tgl\\.?)?\\s*[:\\-]?\\s*${dateTok}`, 'i'));
  if (dojMatch) {
    result.doj = parseIndoDateToYmd(dojMatch[1]);
  }

  const durMatch = text.match(/\b(?:selama|jangka\s*waktu(?:\s*kontrak)?|durasi(?:\s*kontrak)?)\s*[:\-]?\s*(\d{1,2}\s*(?:bulan|tahun|hari|minggu)(?:\s*\([^)]+\))?)/i);
  if (durMatch) {
    result.durasiKontrak = cleanValue(durMatch[1]);
  }

  return result;
}

/**
 * Ambil blok baris identitas PIHAK PERTAMA (untuk membaca Instansi / Site Unit / Bisnis Unit).
 */
function extractFirstPartyLines(lines) {
  const p1MarkerRe = /\bpihak\s*(?:ke\s*[-]?\s*)?(?:pertama|satu|1|i)\b/i;
  const p2MarkerRe = /\bpihak\s*(?:ke\s*[-]?\s*)?(?:dua|2|ii)\b/i;
  const disebutP1Re = /(?:selanjutnya|yang(?:\s+selanjutnya)?|untuk\s+selanjutnya)?\s*(?:disebut|selaku)(?:\s+(?:sebagai|dengan))?\s+pihak\s*(?:ke\s*[-]?\s*)?(?:pertama|satu|1|i)\b/i;
  const pasalOrBodyRe = /^(?:pasal\s*\d+|bahwa\s+berdasar|demikian\s+perjanjian|atas\s+dasar\s+uraian)/i;

  const bodyStartIdx = lines.findIndex(l => pasalOrBodyRe.test(stripListMarker(l)));
  const headerArea = bodyStartIdx > 0 ? lines.slice(0, bodyStartIdx) : lines.slice(0, 35);

  let endIdx = -1;
  for (let i = 0; i < headerArea.length; i++) {
    const isDirect = disebutP1Re.test(headerArea[i]);
    const isWrapped = !isDirect && i > 0 && p1MarkerRe.test(headerArea[i]) && !disebutP1Re.test(headerArea[i - 1])
      && disebutP1Re.test(`${headerArea[i - 1]} ${headerArea[i]}`);
    if (isDirect || isWrapped) {
      endIdx = i;
      break;
    }
  }

  if (endIdx === -1) {
    for (let i = 0; i < headerArea.length; i++) {
      if (!p2MarkerRe.test(headerArea[i])) continue;
      const isIntroBoth = p1MarkerRe.test(headerArea[i]) && /\b(?:antara|oleh|dengan|dan|maka|sepakat)\b/i.test(headerArea[i]);
      if (!isIntroBoth && i > 0) {
        endIdx = i - 1;
        break;
      }
    }
  }

  if (endIdx === -1) return [];

  let startIdx = 0;
  for (let i = 0; i < endIdx; i++) {
    if (!p1MarkerRe.test(headerArea[i])) continue;
    const isIntroBoth = p2MarkerRe.test(headerArea[i]) && /\b(?:antara|oleh|dengan|dan|maka|sepakat)\b/i.test(headerArea[i]);
    if (!isIntroBoth) {
      startIdx = i;
      break;
    }
  }

  return headerArea.slice(startIdx, endIdx + 1);
}

/**
 * Ekstrak Instansi / Perusahaan pada blok PIHAK PERTAMA untuk Site Unit / Bisnis Unit.
 */
function extractFirstPartyInstitution(p1Lines, fullText = '') {
  const SEP = '(?:\\s*[:;=!\\-–—]\\s*|\\s{2,})';
  if (Array.isArray(p1Lines) && p1Lines.length > 0) {
    let inst = extractLabeledValue(p1Lines, [
      new RegExp(`^(?:nama\\s*instansi|instansi|site\\s*unit|bisnis\\s*unit|business\\s*unit|unit\\s*bisnis|unit\\s*kerja|nama\\s*perusahaan|perusahaan|lembaga|organisasi|badan\\s*usaha)${SEP}(.+)$`, 'i')
    ]);
    if (inst) {
      return inst
        .replace(/\s*,?\s*(?:yang\s+)?(?:berkedudukan|beralamat|selanjutnya\s+disebut).*$/i, '')
        .trim();
    }

    const p1Text = p1Lines.join('\n');
    const orgMatch =
      p1Text.match(/(?:bertindak\s+(?:untuk\s+dan\s+)?atas\s+nama|atas\s+nama|mewakili|dari\s+instansi|instansi)\s+((?:PT|CV|UD|PD|YAYASAN|KOPERASI|PERUM)\.?\s+[A-Z0-9][A-Za-z0-9\s.&'-]{2,70}?)(?=\s*(?:,|\n|berkedudukan|beralamat|yang\s+selanjutnya|selanjutnya|dengan\b|$))/i)
      || p1Text.match(/\b((?:PT|CV|UD|PD|YAYASAN|KOPERASI|PERUM)\.?\s+[A-Z0-9][A-Za-z0-9\s.&'-]{2,70}?)(?=\s*(?:,|\n|berkedudukan|beralamat|yang\s+selanjutnya|selanjutnya\s+disebut|$))/i);
    if (orgMatch) return cleanValue(orgMatch[1]);
  }

  // Fallback jika header Pihak Pertama tidak terisolasi rapi
  const fallbackMatch = fullText.match(/(?:^|\n)\s*(?:nama\s*)?instansi\s*[:;=!\-–—]\s*([^\n,;]{2,80})/i);
  if (fallbackMatch) return cleanValue(fallbackMatch[1]);
  return '';
}

/**
 * Ambil isi Pasal 1 (keseluruhan) atau poin tertentu (mis. 'a' atau 'c').
 */
function extractPasal1Section(text) {
  const s = String(text || '');
  const m = s.match(/(?:^|\n)\s*pasal\s*1\b([\s\S]*?)(?=(?:\n\s*pasal\s*2\b|$))/i);
  return m ? m[1] : '';
}

function extractPasal1Clause(text, letter) {
  const pasal1 = extractPasal1Section(text);
  if (!pasal1) return '';
  const l = String(letter || '').toLowerCase();
  const startRe = new RegExp(`(?:^|\\n)\\s*\\(?${l}\\)?[.)]\\s+([\\s\\S]*)`, 'i');
  const startMatch = pasal1.match(startRe);
  if (!startMatch) return '';

  const tail = startMatch[1];
  const nextChar = String.fromCharCode(l.charCodeAt(0) + 1);
  // Stop pada poin berikutnya (b./c./d. atau (2))
  const stopRe = new RegExp(`(?:\\n|\\s{2,})(?:\\(?[${nextChar}-z]\\)?[.)]\\s+|\\(?\\d{1,2}\\)?[.)]\\s+|pasal\\s*\\d+\\b)`, 'i');
  const stopMatch = tail.match(stopRe);
  const body = stopMatch ? tail.slice(0, stopMatch.index) : tail;
  return body.replace(/\s+/g, ' ').trim();
}

function parsePkwtText(rawText) {
  const text = normalizeMultilineText(rawText);
  const lines = preprocessLinesForParsing(text);
  const safeLines = stripFirstPartyIdentityLines(lines);
  const p2Lines = extractSecondPartyLines(lines);

  const SEP = '(?:\\s*[:;=!\\-–—]\\s*|\\s{2,})';

  // 1. Nama Lengkap (WAJIB dari Pihak Kedua, jangan pernah ambil Pihak Pertama)
  const NAMA_W = '(?:n[a4](?:m|rn)[a4])';
  const LENGKAP_W = '(?:l[e3]ng[kq][a4e]p?)';
  const namePatterns = [
    new RegExp(`^(?:${NAMA_W}\\s*${LENGKAP_W}\\s*pihak\\s*(?:kedua|ke\\s*2|ii)|${NAMA_W}\\s*pihak\\s*(?:kedua|ke\\s*2|ii))${SEP}(.+)$`, 'i'),
    new RegExp(`^(?:${NAMA_W}\\s*${LENGKAP_W}|${NAMA_W}\\s*karyawan|${NAMA_W}\\s*pekerja|${NAMA_W})${SEP}(.+)$`, 'i'),
    new RegExp(`^${NAMA_W}\\s*${LENGKAP_W}\\s+([A-Z][A-Za-z.'\\s]{2,55})$`, 'i')
  ];
  let fullName = extractLabeledValue(p2Lines, namePatterns);
  if (!fullName && safeLines !== lines) {
    fullName = extractLabeledValue(safeLines, namePatterns);
  } else if (!fullName && p2Lines !== safeLines) {
    fullName = extractLabeledValue(safeLines, namePatterns, { pickLast: true });
  }
  if (!fullName) {
    const p2Text = p2Lines.join('\n');
    const inlineP2 = p2Text.match(/yang\s+bertanda\s+tangan\s+di\s+bawah\s+ini\s*[:\-]\s*([A-Z][A-Za-z.'\s]{2,60}?)(?=\s*(?:\n|,|nik|no\.?\s*ktp|tempat|alamat|$))/i);
    if (inlineP2) fullName = cleanValue(inlineP2[1]);
  }
  if (!fullName) {
    // Fallback toleran OCR di dalam blok Pihak Kedua (mis. huruf pada label "Nama Lengkap" terdistorsi atau titik dua hilang)
    const searchPool = p2Lines.length ? p2Lines : safeLines;
    for (const ln of searchPool) {
      const cleanedLn = stripListMarker(ln);
      const looseName = cleanedLn.match(/^(?:[nm](?:a|4)(?:m|rn)(?:a|4)|n\.?\s*lengkap)(?:\s+[a-z]{3,12})?\s*[:;=!\-–—·•.,]*\s+([A-Za-z][A-Za-z.'\s]{2,55})$/i);
      if (looseName && !/^(?:lengkap|karyawan|pekerja|pihak|ktp|perusahaan)\b/i.test(looseName[1])) {
        fullName = cleanValue(looseName[1]);
        break;
      }
    }
  }
  if (!fullName && p2Lines.length) {
    // Jika baris identitas lain di Pihak Kedua terbaca, cek baris tepat di atas Jenis Kelamin / TTL / No. KTP
    const anchorIdx = p2Lines.findIndex(l => /^(?:jen[i1]s\s*kelamin|te[mr]pat|ttl|no\.?\s*ktp|nik)\b/i.test(stripListMarker(l)));
    if (anchorIdx > 0) {
      const above = p2Lines[anchorIdx - 1];
      if (!/pihak\s*(?:pertama|satu|kedua|dua)|yang\s+bertanda|bertindak/i.test(above)) {
        const tailMatch = above.match(/[:;=!\-–—·•]\s*([A-Za-z][A-Za-z.'\s]{2,50})$/)
          || above.match(/^\s*(?:2[.):,]?\s+)?([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){1,3})\s*$/);
        if (tailMatch && !/^(?:nama\s*lengkap|jenis\s*kelamin|pihak\s*kedua)$/i.test(tailMatch[1].trim())) {
          fullName = cleanValue(tailMatch[1]);
        }
      }
    }
  }
  if (fullName) {
    fullName = fullName
      .replace(/\s+(?:nik|no\.?\s*ktp|nomor\s*ktp|tempat|alamat|jenis\s*kelamin).*$/i, '')
      .replace(/\s*\(?\s*selanjutnya\s+disebut.*$/i, '')
      .trim();
  }

  // 2. NIK KTP (dari Pihak Kedua / safeLines setelah Pihak Pertama)
  const nikPatterns = [
    new RegExp(`^(?:nik\\s*ktp|no\\.?\\s*ktp|nomor\\s*ktp|nomor\\s*induk\\s*kependudukan|no\\.?\\s*identitas|nik)${SEP}(.+)$`, 'i')
  ];
  let nikRaw = extractLabeledValue(p2Lines, nikPatterns);
  if (!nikRaw && p2Lines !== safeLines) {
    nikRaw = extractLabeledValue(safeLines, nikPatterns, { pickLast: true });
  }
  let nikKtp = extractNikFromString(nikRaw);
  if (!nikKtp) {
    const p2Text = p2Lines.join('\n');
    const safeText = safeLines.join('\n');
    const fallbackNik = p2Text.match(/\b([1-9]\d{3}[\s.\-]?\d{4}[\s.\-]?\d{4}[\s.\-]?\d{4})\b/)
      || safeText.match(/\b([1-9]\d{3}[\s.\-]?\d{4}[\s.\-]?\d{4}[\s.\-]?\d{4})\b/);
    if (fallbackNik) nikKtp = fallbackNik[1].replace(/\D/g, '');
  }

  // 3. Alamat (dari Pihak Kedua / safeLines setelah Pihak Pertama)
  const alamatPatterns = [
    new RegExp(`^(?:alamat\\s*ktp|alamat\\s*lengkap|alamat\\s*domisili|alamat\\s*sesuai\\s*ktp|alamat|tempat\\s*tinggal)${SEP}(.+)$`, 'i')
  ];
  let alamat = extractLabeledValue(p2Lines, alamatPatterns, { multiline: true });
  if (!alamat && p2Lines !== safeLines) {
    alamat = extractLabeledValue(safeLines, alamatPatterns, { multiline: true, pickLast: true });
  }
  if (alamat) {
    alamat = alamat
      .replace(/\s*,?\s*bertindak\s+untuk\s+dan\s+atas\s+nama.*$/i, '')
      .replace(/\s*,?\s*\(?\s*yang\s+selanjutnya\s+disebut.*$/i, '')
      .replace(/\s*,?\s*\(?\s*selanjutnya\s+disebut.*$/i, '')
      .trim();
  }
  const addrParts = extractAddressParts(alamat);

  // 4 & 5. Tempat & Tanggal Lahir (dari Pihak Kedua / safeLines)
  const tmptPatterns = [new RegExp(`^(?:te[mr]pat\\s*lahir)${SEP}(.+)$`, 'i')];
  const tglPatterns = [new RegExp(`^(?:tanggal\\s*lahir|tgl\\.?\\s*lahir)${SEP}(.+)$`, 'i')];
  const ttlPatterns = [
    new RegExp(`^(?:te[mr]pat\\s*(?:[,/&]|\\s+dan\\s+)?\\s*(?:tanggal|tgl\\.?)\\s*lahir|te[mr]pat\\s*tgl\\.?\\s*lahir|ttl)${SEP}(.+)$`, 'i')
  ];

  let tempatLahir = extractLabeledValue(p2Lines, tmptPatterns) || extractLabeledValue(safeLines, tmptPatterns, { pickLast: true });
  let tglLahirRaw = extractLabeledValue(p2Lines, tglPatterns) || extractLabeledValue(safeLines, tglPatterns, { pickLast: true });
  let tanggalLahir = parseIndoDateToYmd(tglLahirRaw);

  const ttlRaw = extractLabeledValue(p2Lines, ttlPatterns) || extractLabeledValue(safeLines, ttlPatterns, { pickLast: true });
  if (ttlRaw) {
    const parsedTtlDate = parseIndoDateToYmd(ttlRaw);
    if (parsedTtlDate && !tanggalLahir) tanggalLahir = parsedTtlDate;
    if (!tempatLahir) {
      const placePart = ttlRaw
        .replace(/[,/]\s*[0-9OlI]{1,2}.*$/, '')
        .replace(/\b[0-9OlI]{1,2}[\s\-]+[a-zA-Z01]{3,14}[\s\-]+[0-9OlI]{4}\b.*$/, '')
        .replace(/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b.*$/, '')
        .replace(/[,/\-]+$/, '')
        .trim();
      if (placePart) tempatLahir = placePart;
    }
  }

  // 6. Jenis Kelamin (dari Pihak Kedua / safeLines)
  const genderPatterns = [new RegExp(`^(?:jen[i1]s\\s*kelamin|kelamin|gender)${SEP}(.+)$`, 'i')];
  const genderRaw = extractLabeledValue(p2Lines, genderPatterns) || extractLabeledValue(safeLines, genderPatterns, { pickLast: true });
  let jenisKelamin = normalizeGender(genderRaw);
  if (!jenisKelamin) {
    const gText = p2Lines.join('\n');
    const safeText = safeLines.join('\n');
    if (/\bjenis\s*kelamin\b[^\n]*(laki|pria)/i.test(gText)) jenisKelamin = 'Laki-laki';
    else if (/\bjenis\s*kelamin\b[^\n]*(perempuan|wanita)/i.test(gText)) jenisKelamin = 'Perempuan';
    else if (/\bjenis\s*kelamin\b[^\n]*(laki|pria)/i.test(safeText)) jenisKelamin = 'Laki-laki';
    else if (/\bjenis\s*kelamin\b[^\n]*(perempuan|wanita)/i.test(safeText)) jenisKelamin = 'Perempuan';
  }

  // 7. Tanggal Masuk (DOJ)
  const dojRaw = extractLabeledValue(lines, [
    new RegExp(`^(?:tanggal\\s*masuk|tgl\\.?\\s*masuk|mulai\\s*bekerja|mulai\\s*kerja|tanggal\\s*mulai\\s*kerja|tgl\\.?\\s*mulai\\s*kerja|tanggal\\s*bergabung|tgl\\.?\\s*bergabung|mulai\\s*aktif|tanggal\\s*efektif|tgl\\.?\\s*efektif|tanggal\\s*diterima|tgl\\.?\\s*diterima|tmt|doj|date\\s*of\\s*join(?:ing)?|join\\s*date|entry\\s*date|hire\\s*date)${SEP}(.+)$`, 'i')
  ]);
  let doj = parseIndoDateToYmd(dojRaw);

  // 8 & 9. Periode Kontrak
  let kontrakMulai = parseIndoDateToYmd(extractLabeledValue(lines, [
    new RegExp(`^(?:tanggal\\s*mulai\\s*(?:periode\\s*)?kontrak|tgl\\.?\\s*mulai\\s*kontrak|mulai\\s*(?:periode\\s*)?kontrak|awal\\s*kontrak|berlaku\\s*mulai|mulai\\s*berlaku)${SEP}(.+)$`, 'i')
  ]));
  let kontrakBerakhir = parseIndoDateToYmd(extractLabeledValue(lines, [
    new RegExp(`^(?:tanggal\\s*berakhir\\s*(?:periode\\s*)?kontrak|tgl\\.?\\s*berakhir\\s*kontrak|tanggal\\s*akhir\\s*kontrak|akhir\\s*(?:periode\\s*)?kontrak|berakhir\\s*pada|masa\\s*berakhir|berlaku\\s*sampai)${SEP}(.+)$`, 'i')
  ]));

  const periodeRaw = extractLabeledValue(lines, [
    new RegExp(`^(?:periode\\s*(?:kontrak|pkwt)|masa\\s*(?:kontrak|perjanjian)|jangka\\s*waktu\\s*(?:kontrak|perjanjian)?)${SEP}(.+)$`, 'i')
  ]);
  if (periodeRaw && (!kontrakMulai || !kontrakBerakhir)) {
    const parts = periodeRaw.split(/\s+(?:s\/d|s\.d\.?|sd|sampai\s+dengan|sampai|hingga|\-|–|—)\s+/i);
    if (parts.length >= 2) {
      if (!kontrakMulai) kontrakMulai = parseIndoDateToYmd(parts[0]);
      if (!kontrakBerakhir) kontrakBerakhir = parseIndoDateToYmd(parts[parts.length - 1]);
    }
  }

  const narrative = extractNarrativeContractDates(text);
  if (!kontrakMulai && narrative.kontrakMulai) kontrakMulai = narrative.kontrakMulai;
  if (!kontrakBerakhir && narrative.kontrakBerakhir) kontrakBerakhir = narrative.kontrakBerakhir;
  if (!doj && narrative.doj) doj = narrative.doj;
  if (!doj && kontrakMulai) doj = kontrakMulai;

  // 10. Site Unit / Bisnis Unit (diambil dari Instansi pada PIHAK PERTAMA)
  const p1Lines = extractFirstPartyLines(lines);
  let bisnisUnit = extractFirstPartyInstitution(p1Lines, text);
  if (!bisnisUnit) {
    bisnisUnit = extractLabeledValue(lines, [
      new RegExp(`^(?:site\\s*unit|bisnis\\s*unit|business\\s*unit|unit\\s*bisnis|unit\\s*kerja|bu)${SEP}(.+)$`, 'i')
    ]);
  }

  // 11. Site Bisnis (prioritas: Pasal 1 poin c bagian "bersedia ditugaskan di ...")
  const pasal1Section = extractPasal1Section(text);
  const pasal1C = extractPasal1Clause(text, 'c');
  const assignedRe = /bersedia\s+(?:untuk\s+)?ditugaskan\s+(?:di|pada)\s+((?:(?:PT|CV|UD|PD)\.\s*)?[^\n.,;]{2,90}?)(?=\s+(?:dan\s*\/?\s*atau|atau|serta|untuk|dengan|dalam|yang|selama|apabila|sewaktu[\s\-]?waktu|sesuai|pihak\s+pertama)\b|\s*[,.;]|\s*$)/i;
  let siteBisnis = '';
  if (pasal1C) {
    const mc = pasal1C.match(assignedRe);
    if (mc) siteBisnis = cleanValue(mc[1]);
  }
  if (!siteBisnis && pasal1Section) {
    const mp = pasal1Section.replace(/\s+/g, ' ').match(assignedRe);
    if (mp) siteBisnis = cleanValue(mp[1]);
  }
  if (!siteBisnis) {
    const placeMatch = text.replace(/\s+/g, ' ').match(assignedRe);
    if (placeMatch) siteBisnis = cleanValue(placeMatch[1]);
  }
  if (!siteBisnis) {
    siteBisnis = extractLabeledValue(lines, [
      new RegExp(`^(?:site\\s*bisnis|nama\\s*site|lokasi\\s*penempatan|lokasi\\s*kerja|tempat\\s*kerja|penempatan|area\\s*kerja|project|proyek|site)${SEP}(.+)$`, 'i')
    ]);
  }
  if (!siteBisnis) {
    const placeMatch = text.match(/(?:ditugaskan\s+(?:di|pada)|ditempatkan\s+(?:di|pada)|lokasi\s+(?:kerja|penempatan)\s+di)\s+([^\n.,;]{3,80}?)(?=\s+(?:dan\s*\/?\s*atau|serta|untuk|dengan|dalam|yang|,|\.|;|\n|$))/i)
      || text.match(/pekerjaan[^.\n]{0,60}?\bdari\s+(PT\.?\s+[A-Z0-9][A-Za-z0-9\s.&'-]{2,60}?)(?=\s+(?:dengan\s+pihak|yang|,|\n|$))/i);
    if (placeMatch) siteBisnis = cleanValue(placeMatch[1]);
  }

  // 12. Posisi (prioritas utama: Pasal 1 poin a pada frasa "Mengikatkan diri sebagai Karyawan ... di posisi ...")
  const pasal1A = extractPasal1Clause(text, 'a');
  const posStop = '(?=\\s+(?:yang\\b|di\\s+pt\\b|pada\\s+pt\\b|di\\s+site\\b|di\\s+klien\\b|di\\s+perusahaan\\b|di\\s+lokasi\\b|untuk\\b|dengan\\b|sesuai\\b|dan\\s+(?:memahami|siap|bersedia|menjalankan|tunduk|patuh|wajib)\\b)|\\s*[,.;]|\\s*$)';
  const mengikatPosRe = new RegExp(`mengikatkan\\s+diri\\s+sebagai\\s+karyawan[\\s\\S]{0,120}?\\b(?:d[il]|pada)\\s+pos[i1l]s[i1l]\\s*[:;=!\\-]?\\s*([A-Za-z0-9][A-Za-z0-9\\s/&().-]{1,60}?)${posStop}`, 'i');
  const diPosisiRe = new RegExp(`\\b(?:d[il]|pada)\\s+pos[i1l]s[i1l]\\s*[:;=!\\-]?\\s*([A-Za-z0-9][A-Za-z0-9\\s/&().-]{1,60}?)${posStop}`, 'i');

  let jabatan = '';
  const flatPasal1 = pasal1Section ? pasal1Section.replace(/\s+/g, ' ') : '';
  const flatText = text.replace(/\s+/g, ' ');

  // Prioritas 1: "Mengikatkan diri sebagai Karyawan ... di posisi ..." (di Pasal 1 poin a -> Pasal 1 -> dokumen penuh)
  const mMengikat =
    (pasal1A && pasal1A.match(mengikatPosRe))
    || (flatPasal1 && flatPasal1.match(mengikatPosRe))
    || flatText.match(mengikatPosRe);
  if (mMengikat) {
    jabatan = cleanValue(mMengikat[1]);
  }

  // Prioritas 2: frasa lain di Pasal 1 poin a
  if (!jabatan && pasal1A) {
    const posA =
      pasal1A.match(diPosisiRe)
      || pasal1A.match(new RegExp(`\\b(?:pos[i1l]s[i1l]\\s*(?:\\/\\s*jabatan)?|jabatan\\s*(?:\\/\\s*posisi)?)\\s*[:;=!\\-]\\s*([A-Za-z0-9][A-Za-z0-9\\s/&().-]{1,60}?)${posStop}`, 'i'))
      || pasal1A.match(new RegExp(`(?:\\b(?:dengan|memegang)\\s+jabatan(?:\\s+sebagai)?|\\b(?:dipekerjakan|ditugaskan|bekerja|menjabat|ditempatkan|diangkat)\\s+sebagai\\s+(?!karyawan\\b|pihak\\b|tenaga\\s+kerja\\b|pekerja\\b))\\s*[:\\-]?\\s*([A-Za-z0-9][A-Za-z0-9\\s/&().-]{1,60}?)${posStop}`, 'i'));
    if (posA) jabatan = cleanValue(posA[1]);
  }

  let departemen = jabatan;
  if (!departemen) {
    departemen = extractLabeledValue(lines, [
      new RegExp(`^(?:departemen|department|divisi|bagian)${SEP}(.+)$`, 'i')
    ]);
  }
  if (!departemen) {
    const deptMatch = text.match(/(?:pada\s+(?:departemen|divisi|bagian)|sebagai\s+[^.\n]{2,40}\s+di\s+(?:departemen|divisi|bagian))\s+([^\n.,;]{2,50})/i);
    if (deptMatch) departemen = cleanValue(deptMatch[1]);
  }

  // 13. Informasi Tambahan PKWT (Fallback Jabatan/Posisi, No HP, Nama Perusahaan, Durasi, Wilayah KTP)
  const safeText = safeLines.join('\n');
  if (!jabatan) {
    jabatan = extractLabeledValue(p2Lines, [
      new RegExp(`^(?:jabatan\\s*(?:\\/\\s*posisi)?|pos[i1l]s[i1l]\\s*(?:\\/\\s*jabatan)?|posisi\\s*pekerjaan|pekerjaan)${SEP}(.+)$`, 'i')
    ]) || extractLabeledValue(safeLines, [
      new RegExp(`^(?:jabatan\\s*(?:\\/\\s*posisi)?|pos[i1l]s[i1l]\\s*(?:\\/\\s*jabatan)?|posisi\\s*pekerjaan)${SEP}(.+)$`, 'i')
    ], { pickLast: true });
  }
  if (!jabatan) {
    const jabSearch = safeText || text;
    const jabMatch = jabSearch.match(diPosisiRe)
      || jabSearch.match(new RegExp(`(?:\\b(?:dengan|memegang)\\s+jabatan(?:\\s+sebagai)?|\\b(?:dipekerjakan|ditugaskan|bekerja|menjabat)\\s+sebagai\\s+(?!karyawan\\b|pihak\\b|tenaga\\s+kerja\\b))\\s*[:\\-]?\\s*([A-Za-z0-9][A-Za-z0-9\\s/&().-]{1,60}?)${posStop}`, 'i'))
      || flatText.match(diPosisiRe);
    if (jabMatch) jabatan = cleanValue(jabMatch[1]);
  }
  if (jabatan) departemen = jabatan;

  const noHpRaw = extractLabeledValue(p2Lines, [
    new RegExp(`^(?:no\\.?\\s*hp|no\\.?\\s*telp|no\\.?\\s*telepon|nomor\\s*(?:hp|telepon)|whatsapp|wa)${SEP}(.+)$`, 'i')
  ]) || extractLabeledValue(lines, [
    new RegExp(`^(?:no\\.?\\s*hp|no\\.?\\s*telp|no\\.?\\s*telepon|nomor\\s*(?:hp|telepon)|whatsapp)${SEP}(.+)$`, 'i')
  ], { pickLast: true });
  const noHp = (fixOcrDigits(noHpRaw).replace(/[^\d+]/g, '').match(/(?:\+?62|0)8\d{7,12}/) || [''])[0];

  const kotaKtp = extractLabeledValue(p2Lines, [new RegExp(`^(?:kota|kabupaten|kota\\s*\\/\\s*kabupaten(?:\\s*ktp)?)${SEP}(.+)$`, 'i')]) || addrParts.kotaKtp;
  const kecamatanKtp = extractLabeledValue(p2Lines, [new RegExp(`^(?:kecamatan(?:\\s*ktp)?)${SEP}(.+)$`, 'i')]) || addrParts.kecamatanKtp;
  const desaKtp = extractLabeledValue(p2Lines, [new RegExp(`^(?:desa|kelurahan|desa\\s*\\/\\s*kelurahan(?:\\s*ktp)?)${SEP}(.+)$`, 'i')]) || addrParts.desaKtp;

  const empCompMatch =
    text.match(/(?:mengikatkan\s+diri\s+sebagai\s+karyawan|sebagai\s+karyawan|bekerja\s+(?:di|pada))\s+(PT\.?\s+[A-Z0-9][A-Za-z0-9\s.&'-]{2,65}?)(?=\s+(?:di\s+posisi|pada\s+posisi|sebagai|yang|untuk|,|\.|;|\n|$))/i)
    || text.match(/(?:atas\s+nama|mewakili)\s+(PT\.?\s+[A-Z0-9][A-Za-z0-9\s.&'-]{2,65}?)(?=\s+(?:,|\n|berkedudukan|yang\s+selanjutnya|selanjutnya|dengan|$))/i)
    || text.match(/\b(PT\.?\s+[A-Z0-9][A-Za-z0-9\s.&'-]{2,65}?)(?=\s*(?:,|\n|berkedudukan|yang\s+selanjutnya|selanjutnya\s+disebut\s+(?:sebagai\s+)?pihak\s*(?:pertama|1|i)))/i)
    || text.match(/\b(PT\.?\s+[A-Z0-9][A-Za-z0-9\s.,&'-]{2,55}?)(?=\s*(?:,|\n|berkedudukan|yang\s+selanjutnya|selanjutnya|dengan\s+pihak|di\s+posisi|$))/i);
  const namaPerusahaan = empCompMatch ? cleanValue(empCompMatch[1]) : '';

  const durasiKontrak = extractLabeledValue(lines, [
    new RegExp(`^(?:durasi\\s*kontrak|lama\\s*kontrak)${SEP}(.+)$`, 'i')
  ]) || narrative.durasiKontrak;

  return {
    fullName,
    nikKtp,
    alamat,
    tempatLahir,
    tanggalLahir,
    jenisKelamin,
    doj,
    kontrakMulai,
    kontrakBerakhir,
    bisnisUnit,
    siteBisnis,
    departemen,
    jabatan,
    noHp,
    kotaKtp,
    kecamatanKtp,
    desaKtp,
    namaPerusahaan,
    durasiKontrak
  };
}

const PKWT_FIELD_LABELS = [
  { key: 'fullName', label: 'Nama Lengkap', type: 'text' },
  { key: 'nikKtp', label: 'NIK KTP', type: 'exact' },
  { key: 'alamat', label: 'Alamat', type: 'text' },
  { key: 'tempatLahir', label: 'Tempat Lahir', type: 'text' },
  { key: 'tanggalLahir', label: 'Tanggal Lahir', type: 'date' },
  { key: 'jenisKelamin', label: 'Jenis Kelamin', type: 'text' },
  { key: 'doj', label: 'Tanggal Masuk (DOJ)', type: 'date' },
  { key: 'kontrakMulai', label: 'Tanggal Mulai Periode Kontrak', type: 'date' },
  { key: 'kontrakBerakhir', label: 'Tanggal Berakhir Periode Kontrak', type: 'date' },
  { key: 'bisnisUnit', label: 'Site Unit / Bisnis Unit', type: 'text' },
  { key: 'siteBisnis', label: 'Site Bisnis', type: 'text' },
  { key: 'departemen', label: 'Posisi', type: 'text' }
];

function toStructuredJson(ext) {
  const e = ext || {};
  const valOrNull = (v) => (v && String(v).trim() ? String(v).trim() : null);
  return {
    nama_lengkap: valOrNull(e.fullName),
    nik_ktp: valOrNull(e.nikKtp),
    tempat_lahir: valOrNull(e.tempatLahir),
    tanggal_lahir: valOrNull(e.tanggalLahir),
    jenis_kelamin: valOrNull(e.jenisKelamin),
    alamat: valOrNull(e.alamat),
    kota_kabupaten_ktp: valOrNull(e.kotaKtp),
    kecamatan_ktp: valOrNull(e.kecamatanKtp),
    desa_kelurahan_ktp: valOrNull(e.desaKtp),
    jabatan: valOrNull(e.jabatan),
    departemen: valOrNull(e.departemen),
    site_bisnis: valOrNull(e.siteBisnis),
    bisnis_unit: valOrNull(e.bisnisUnit),
    tanggal_masuk: valOrNull(e.doj),
    mulai_kontrak: valOrNull(e.kontrakMulai),
    akhir_kontrak: valOrNull(e.kontrakBerakhir),
    no_hp: valOrNull(e.noHp),
    nama_perusahaan: valOrNull(e.namaPerusahaan),
    durasi_kontrak: valOrNull(e.durasiKontrak)
  };
}

function countExtractedFields(extracted) {
  if (!extracted || typeof extracted !== 'object') return 0;
  return PKWT_FIELD_LABELS.reduce((n, f) => n + (extracted[f.key] ? 1 : 0), 0);
}

function validatePkwtExtraction(extracted, rawText, targetEmployee = null, allEmployees = []) {
  const scanErrors = [];
  const missingFields = [];
  const invalidFields = [];
  const mismatches = [];

  if (!rawText || rawText.trim().length < 15) {
    scanErrors.push('Teks tidak terbaca: kualitas gambar kurang, coba foto lebih terang dan tegak lurus');
  }

  // Validasi ketat NIK: wajib 16 digit; jika tidak valid, kosongkan agar tidak mengisi nilai salah ke form
  if (extracted.nikKtp && !/^\d{16}$/.test(extracted.nikKtp)) {
    scanErrors.push(`NIK tidak valid ("${extracted.nikKtp}", ${extracted.nikKtp.length} digit; harus 16 digit angka) sehingga dikosongkan.`);
    extracted.nikKtp = '';
    invalidFields.push('nikKtp');
  }

  // Validasi format & logika tanggal; kosongkan yang tidak valid
  for (const dk of ['tanggalLahir', 'doj', 'kontrakMulai', 'kontrakBerakhir']) {
    if (extracted[dk] && !/^\d{4}-\d{2}-\d{2}$/.test(extracted[dk])) {
      extracted[dk] = '';
      invalidFields.push(dk);
    }
  }

  if (extracted.tanggalLahir) {
    const todayYmd = new Date().toISOString().slice(0, 10);
    if (extracted.tanggalLahir >= todayYmd) {
      scanErrors.push(`Tanggal lahir (${extracted.tanggalLahir}) tidak valid sehingga dikosongkan.`);
      extracted.tanggalLahir = '';
      invalidFields.push('tanggalLahir');
    }
  }

  if (extracted.kontrakMulai && extracted.kontrakBerakhir && extracted.kontrakBerakhir < extracted.kontrakMulai) {
    scanErrors.push(`Akhir kontrak (${extracted.kontrakBerakhir}) lebih awal dari mulai kontrak (${extracted.kontrakMulai}) sehingga dikosongkan.`);
    extracted.kontrakBerakhir = '';
    invalidFields.push('kontrakBerakhir');
  }

  if (extracted.jenisKelamin && !['Laki-laki', 'Perempuan'].includes(extracted.jenisKelamin)) {
    extracted.jenisKelamin = normalizeGender(extracted.jenisKelamin);
    if (!extracted.jenisKelamin) invalidFields.push('jenisKelamin');
  }

  for (const f of PKWT_FIELD_LABELS) {
    if (!extracted[f.key]) {
      missingFields.push(f.label);
    }
  }

  if (targetEmployee) {
    for (const f of PKWT_FIELD_LABELS) {
      const scannedVal = String(extracted[f.key] || '').trim();
      const systemVal = String(targetEmployee[f.key] || '').trim();
      if (!scannedVal || !systemVal) continue;

      let same = false;
      if (f.type === 'exact' || f.type === 'date') {
        same = scannedVal === systemVal;
      } else {
        same = normalizeTextForCompare(scannedVal) === normalizeTextForCompare(systemVal);
      }

      if (!same) {
        mismatches.push({
          field: f.key,
          label: f.label,
          systemValue: systemVal,
          scannedValue: scannedVal,
          reason: `${f.label} pada dokumen PKWT ("${scannedVal}") tidak sesuai dengan data di sistem ("${systemVal}").`
        });
      }
    }
  } else if (extracted.nikKtp) {
    const dup = allEmployees.find(e => String(e.nikKtp || '') === extracted.nikKtp);
    if (dup && extracted.fullName && normalizeTextForCompare(dup.fullName) !== normalizeTextForCompare(extracted.fullName)) {
      mismatches.push({
        field: 'nikKtp',
        label: 'NIK KTP',
        systemValue: `${dup.nikKtp} (${dup.fullName})`,
        scannedValue: `${extracted.nikKtp} (${extracted.fullName})`,
        reason: `NIK ${extracted.nikKtp} sudah terdaftar atas nama "${dup.fullName}", berbeda dengan nama pada PKWT ("${extracted.fullName}").`
      });
    }
  }

  const hasIssues = scanErrors.length > 0 || mismatches.length > 0;
  return {
    hasIssues,
    scanErrors,
    missingFields,
    invalidFields: [...new Set(invalidFields)],
    mismatches
  };
}

function mapGeminiJsonToExtracted(parsed) {
  const p = parsed || {};
  const alamat = cleanValue(p.alamat);
  const addrParts = extractAddressParts(alamat);
  const nikDigits = extractNikFromString(p.nik_ktp);
  const noHpRaw = cleanValue(p.no_hp);
  const noHp = (fixOcrDigits(noHpRaw).replace(/[^\d+]/g, '').match(/(?:\+?62|0)8\d{7,12}/) || [noHpRaw])[0] || '';

  return {
    fullName: cleanValue(p.nama_lengkap),
    nikKtp: nikDigits,
    alamat,
    tempatLahir: cleanValue(p.tempat_lahir),
    tanggalLahir: parseIndoDateToYmd(p.tanggal_lahir),
    jenisKelamin: normalizeGender(p.jenis_kelamin),
    doj: parseIndoDateToYmd(p.tanggal_masuk),
    kontrakMulai: parseIndoDateToYmd(p.mulai_kontrak),
    kontrakBerakhir: parseIndoDateToYmd(p.akhir_kontrak),
    bisnisUnit: cleanValue(p.bisnis_unit),
    siteBisnis: cleanValue(p.site_bisnis),
    departemen: cleanValue(p.departemen) || cleanValue(p.jabatan),
    jabatan: cleanValue(p.jabatan),
    noHp,
    kotaKtp: cleanValue(p.kota_kabupaten_ktp) || addrParts.kotaKtp,
    kecamatanKtp: cleanValue(p.kecamatan_ktp) || addrParts.kecamatanKtp,
    desaKtp: cleanValue(p.desa_kelurahan_ktp) || addrParts.desaKtp,
    namaPerusahaan: cleanValue(p.nama_perusahaan),
    durasiKontrak: cleanValue(p.durasi_kontrak)
  };
}

async function extractWithGeminiGenAI(mediaInputs, timeoutMs = 45000) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  const { GoogleGenAI, Type } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_VISION_MODEL || 'gemini-2.5-flash';

  const prompt = [
    'Anda adalah sistem HRD AI pembaca dokumen PKWT (Perjanjian Kerja Waktu Tertentu) Indonesia.',
    'Baca dokumen/gambar PKWT terlampir secara menyeluruh dan ekstrak data karyawan (PIHAK KEDUA / Pekerja) ke JSON sesuai skema.',
    'Aturan ketat:',
    '1. nama_lengkap, nik_ktp, tempat_lahir, tanggal_lahir, jenis_kelamin, alamat, dan no_hp HARUS berasal dari PIHAK KEDUA (karyawan), BUKAN PIHAK PERTAMA (perusahaan/HRD).',
    '2. Jika tempat dan tanggal lahir ditulis satu baris (mis. "Tempat/Tgl Lahir: Bandung, 12 Agustus 1995"), pisahkan menjadi tempat_lahir ("Bandung") dan tanggal_lahir ("1995-08-12").',
    '3. Konversi semua tanggal Indonesia ("1 Agustus 2026", "01-08-2026", dll.) ke format YYYY-MM-DD.',
    '4. Jika ada NIK dengan spasi/titik (mis. "3273 2720 1187 0002"), gabungkan menjadi 16 digit angka tanpa spasi.',
    '5. bisnis_unit diambil dari nama Instansi / perusahaan pada bagian PIHAK PERTAMA (mis. "Instansi: PT SHELTER INDONESIA GEMILANG").',
    '6. jabatan dan departemen (Posisi) diambil dari Pasal 1 poin a pada frasa "Mengikatkan diri sebagai Karyawan ... di posisi ..." (ambil hanya nama posisinya).',
    '7. site_bisnis diambil dari Pasal 1 poin c pada kalimat "bersedia ditugaskan di ..." (mis. "PT WAHANA DUTA JAYA RUCIKA").',
    '8. tanggal_masuk (DOJ) diambil dari tanggal mulai bekerja / tanggal masuk / TMT; jika tidak tertulis terpisah, gunakan tanggal mulai kontrak.',
    '9. Kembalikan null untuk setiap field yang TIDAK ditemukan atau tidak terbaca jelas. DILARANG mengarang atau menebak nilai.',
    '10. jenis_kelamin hanya boleh "Laki-laki", "Perempuan", atau null.'
  ].join('\n');

  const parts = [{ text: prompt }];
  for (const item of mediaInputs) {
    const b64 = fs.readFileSync(item.path).toString('base64');
    parts.push({
      inlineData: {
        mimeType: item.mimeType,
        data: b64
      }
    });
  }

  const nullableStr = { type: Type.STRING, nullable: true };
  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      nama_lengkap: nullableStr,
      nik_ktp: nullableStr,
      tempat_lahir: nullableStr,
      tanggal_lahir: nullableStr,
      jenis_kelamin: nullableStr,
      alamat: nullableStr,
      kota_kabupaten_ktp: nullableStr,
      kecamatan_ktp: nullableStr,
      desa_kelurahan_ktp: nullableStr,
      jabatan: nullableStr,
      departemen: nullableStr,
      site_bisnis: nullableStr,
      bisnis_unit: nullableStr,
      tanggal_masuk: nullableStr,
      mulai_kontrak: nullableStr,
      akhir_kontrak: nullableStr,
      no_hp: nullableStr,
      nama_perusahaan: nullableStr,
      durasi_kontrak: nullableStr
    }
  };

  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ScanServiceError('OCR_TIMEOUT', 'Layanan OCR gagal / timeout / kuota habis, coba lagi')), timeoutMs);
  });

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema
        }
      }),
      timeoutPromise
    ]);
    const text = (response && response.text) ? String(response.text) : '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);
    const extracted = mapGeminiJsonToExtracted(parsed);
    return { extracted, structuredJson: parsed };
  } catch (err) {
    const status = err?.status || err?.code || 'GEMINI_ERROR';
    console.error(`[PKWT-SCAN] Gemini API error (${status}):`, err?.message || 'unknown error');
    throw new ScanServiceError('OCR_SERVICE_ERROR', 'Layanan OCR gagal / timeout / kuota habis, coba lagi');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Preprocessing PNG untuk OCR: grayscale, denoise ringan 3x3, contrast stretch,
 * dan adaptive thresholding (Bradley integral image) untuk pencahayaan tidak merata.
 */
function preprocessPngBuffer(pngBuf, mode = 'contrast') {
  try {
    const png = PNG.sync.read(pngBuf);
    const w = png.width;
    const h = png.height;
    const total = w * h;
    if (!total) return pngBuf;

    const lum = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const a = png.data[idx + 3] / 255;
      const r = png.data[idx] * a + 255 * (1 - a);
      const g = png.data[idx + 1] * a + 255 * (1 - a);
      const b = png.data[idx + 2] * a + 255 * (1 - a);
      lum[i] = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
    }

    // Denoise ringan (box blend 3x3 halus untuk meredam bintik kamera tanpa mengaburkan huruf tipis)
    const denoised = new Uint8Array(total);
    const hist = new Uint32Array(256);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let val = lum[i];
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
          const avg = (
            lum[i - w - 1] + lum[i - w] + lum[i - w + 1] +
            lum[i - 1] + lum[i] * 4 + lum[i + 1] +
            lum[i + w - 1] + lum[i + w] + lum[i + w + 1]
          ) / 12;
          val = Math.round(avg);
        }
        denoised[i] = val;
        hist[val]++;
      }
    }

    // Percentile 2% - 98% contrast stretch
    const loCut = Math.floor(total * 0.02);
    const hiCut = Math.floor(total * 0.98);
    let acc = 0;
    let lo = 0;
    let hi = 255;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc <= loCut) lo = v;
      if (acc <= hiCut) hi = v;
    }
    const span = Math.max(1, hi - lo);
    const stretched = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      stretched[i] = Math.max(0, Math.min(255, Math.round(((denoised[i] - lo) * 255) / span)));
    }

    if (mode === 'adaptive') {
      // Bradley integral-image adaptive threshold (tahan bayangan & foto miring)
      const integral = new Uint32Array(total);
      for (let y = 0; y < h; y++) {
        let rowSum = 0;
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          rowSum += stretched[i];
          integral[i] = rowSum + (y > 0 ? integral[i - w] : 0);
        }
      }
      const s = Math.max(12, Math.floor(Math.min(w, h) / 24));
      const t = 0.14;
      for (let y = 0; y < h; y++) {
        const y1 = Math.max(0, y - s);
        const y2 = Math.min(h - 1, y + s);
        for (let x = 0; x < w; x++) {
          const x1 = Math.max(0, x - s);
          const x2 = Math.min(w - 1, x + s);
          const count = (x2 - x1 + 1) * (y2 - y1 + 1);
          const sum = integral[y2 * w + x2]
            - (y1 > 0 ? integral[(y1 - 1) * w + x2] : 0)
            - (x1 > 0 ? integral[y2 * w + (x1 - 1)] : 0)
            + (x1 > 0 && y1 > 0 ? integral[(y1 - 1) * w + (x1 - 1)] : 0);
          const idx = (y * w + x) * 4;
          const outV = (stretched[y * w + x] * count) < (sum * (1 - t)) ? 0 : 255;
          png.data[idx] = outV;
          png.data[idx + 1] = outV;
          png.data[idx + 2] = outV;
          png.data[idx + 3] = 255;
        }
      }
    } else {
      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        const outV = stretched[i];
        png.data[idx] = outV;
        png.data[idx + 1] = outV;
        png.data[idx + 2] = outV;
        png.data[idx + 3] = 255;
      }
    }

    return PNG.sync.write(png);
  } catch {
    return pngBuf;
  }
}

async function createOcrWorker() {
  const { createWorker } = require('tesseract.js');
  const bundledDir = path.join(__dirname, '..', 'data', 'ocr-cache');
  const cacheDir = process.env.VERCEL ? path.join(os.tmpdir(), 'ocr-cache') : bundledDir;
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
  } catch {}
  if (process.env.VERCEL && fs.existsSync(bundledDir)) {
    try {
      for (const f of fs.readdirSync(bundledDir)) {
        const dst = path.join(cacheDir, f);
        if (!fs.existsSync(dst)) fs.copyFileSync(path.join(bundledDir, f), dst);
      }
    } catch {}
  }
  try {
    return await createWorker('ind+eng', 1, { cachePath: cacheDir });
  } catch {
    try {
      return await createWorker('ind', 1, { cachePath: cacheDir });
    } catch {
      return await createWorker('eng', 1, { cachePath: cacheDir });
    }
  }
}

async function recognizeInputsWithTesseract(inputs, { timeoutMs = null, skipContrastPreprocess = false } = {}) {
  const validInputs = (Array.isArray(inputs) ? inputs : [inputs]).filter(Boolean);
  if (!validInputs.length) return '';

  const effectiveTimeout = timeoutMs || Math.max(60000, validInputs.length * 40000);
  const worker = await createOcrWorker();
  const texts = [];
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ScanServiceError('OCR_TIMEOUT', 'Layanan OCR gagal / timeout / kuota habis, coba lagi')), effectiveTimeout);
  });

  try {
    // PSM 6 + preserve_interword_spaces menjaga layout tabel 2-kolom (Label : Nilai) tetap satu baris
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }).catch(() => {});
    const runTask = (async () => {
      for (const item of validInputs) {
        let target = item;
        let rawBuf = null;
        if (Buffer.isBuffer(item)) {
          rawBuf = item;
        } else if (typeof item === 'string' && fs.existsSync(item)) {
          const ext = path.extname(item).toLowerCase();
          if (ext === '.png') {
            rawBuf = fs.readFileSync(item);
            target = skipContrastPreprocess ? rawBuf : preprocessPngBuffer(rawBuf, 'contrast');
          }
        }

        const res1 = await worker.recognize(target);
        let pageText = (res1 && res1.data && res1.data.text) ? res1.data.text.trim() : '';

        if (rawBuf && pageText.length < 60) {
          await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' }).catch(() => {});
          const adapBuf = preprocessPngBuffer(rawBuf, 'adaptive');
          const res2 = await worker.recognize(adapBuf);
          const adapText = (res2 && res2.data && res2.data.text) ? res2.data.text.trim() : '';
          if (adapText.length > pageText.length) {
            pageText = adapText;
          }
          await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }).catch(() => {});
        }

        if (pageText) texts.push(pageText);
      }
    })();

    await Promise.race([runTask, timeoutPromise]);
  } catch (err) {
    if (err instanceof ScanServiceError) throw err;
    console.error('[PKWT-SCAN] Tesseract error:', err?.message || 'OCR error');
    throw new ScanServiceError('OCR_SERVICE_ERROR', 'Layanan OCR gagal / timeout / kuota habis, coba lagi');
  } finally {
    clearTimeout(timer);
    await worker.terminate().catch(() => {});
  }

  return normalizeMultilineText(texts.join('\n'));
}

async function scanPkwtFile(filePath, mimetype, options = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new ScanServiceError('FILE_CORRUPT', 'File tidak dapat dibuka / rusak / terproteksi password');
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) {
    throw new ScanServiceError('FILE_CORRUPT', 'File tidak dapat dibuka / rusak / terproteksi password');
  }

  const isPdf = mimetype === 'application/pdf' || /\.pdf$/i.test(filePath || '');
  const ocrImagePaths = Array.isArray(options.ocrImagePaths) ? options.ocrImagePaths.filter(Boolean) : [];
  const clientText = normalizeMultilineText(options.clientText || '');
  const startPage = Math.max(1, parseInt(options.startPage, 10) || 1);
  const endPage = Math.max(startPage, parseInt(options.endPage, 10) || 3);

  let pdfMeta = null;
  let pdfText = '';
  if (isPdf) {
    const pdfBuf = fs.readFileSync(filePath);
    try {
      const details = await extractPdfDetailsAsync(pdfBuf, { startPage: 1, endPage: 12 });
      pdfMeta = {
        numPages: details.numPages,
        startPage,
        endPage: Math.min(endPage, Math.max(1, details.numPages))
      };
      pdfText = details.text.length >= clientText.length ? details.text : clientText;
    } catch (pdfErr) {
      // Jika browser sudah berhasil merender halaman PDF ke ocrImages, tetap lanjutkan OCR tanpa gagalkan FILE_CORRUPT
      if (!ocrImagePaths.length && !clientText) {
        throw pdfErr;
      }
      pdfText = clientText;
    }
  }

  // 1. Jika GEMINI_API_KEY tersedia, prioritaskan Google Gemini Multimodal (@google/genai)
  let geminiError = null;
  if (process.env.GEMINI_API_KEY) {
    try {
      const mediaInputs = [];
      if (isPdf && ocrImagePaths.length && startPage > 1) {
        for (const p of ocrImagePaths) {
          mediaInputs.push({ path: p, mimeType: 'image/png' });
        }
      } else {
        mediaInputs.push({ path: filePath, mimeType: isPdf ? 'application/pdf' : (mimetype || 'image/jpeg') });
      }
      const aiRes = await extractWithGeminiGenAI(mediaInputs);
      if (aiRes && aiRes.extracted) {
        return {
          engine: 'gemini-vision',
          rawText: pdfText || JSON.stringify(aiRes.structuredJson),
          extracted: aiRes.extracted,
          structuredJson: toStructuredJson(aiRes.extracted),
          pdfMeta
        };
      }
    } catch (err) {
      geminiError = err;
    }
  }

  // 2. Jalur PDF lokal: gunakan teks digital hanya jika field PKWT nyata cukup banyak; jika tidak, lanjut OCR halaman
  if (isPdf) {
    const pdfExtracted = parsePkwtText(pdfText);
    const hasCoreDigital = countExtractedFields(pdfExtracted) >= 5 && Boolean(pdfExtracted.fullName || pdfExtracted.nikKtp);

    if (pdfText.trim().length >= 120 && hasCoreDigital) {
      return {
        engine: 'pdf-text',
        rawText: pdfText,
        extracted: pdfExtracted,
        structuredJson: toStructuredJson(pdfExtracted),
        pdfMeta
      };
    }

    let ocrInputs = ocrImagePaths;
    const fromBrowser = ocrImagePaths.length > 0;
    if (!ocrInputs.length) {
      const embedded = extractEmbeddedImagesFromPdfBuffer(fs.readFileSync(filePath), 6);
      ocrInputs = embedded.map(img => img.buffer);
    }

    if (!ocrInputs.length && geminiError) {
      throw geminiError;
    }

    const ocrText = ocrInputs.length
      ? await recognizeInputsWithTesseract(ocrInputs, { skipContrastPreprocess: fromBrowser })
      : '';
    const combinedText = normalizeMultilineText([pdfText, ocrText].filter(Boolean).join('\n'));
    if (!combinedText && geminiError) {
      throw geminiError;
    }
    const extracted = parsePkwtText(combinedText);
    return {
      engine: ocrInputs.length ? 'pdf-ocr' : 'pdf-text',
      rawText: combinedText,
      extracted,
      structuredJson: toStructuredJson(extracted),
      pdfMeta
    };
  }

  // 3. Jalur Foto lokal: Tesseract OCR (dengan preprocessed image dari client + server adaptive fallback)
  const primaryInputs = ocrImagePaths.length ? ocrImagePaths : [filePath];
  let rawText = await recognizeInputsWithTesseract(primaryInputs, { skipContrastPreprocess: ocrImagePaths.length > 0 });
  let extracted = parsePkwtText(rawText);

  if (ocrImagePaths.length && (rawText.trim().length < 40 || countExtractedFields(extracted) === 0) && fs.existsSync(filePath)) {
    const fallbackText = await recognizeInputsWithTesseract([filePath]);
    const fallbackExtracted = parsePkwtText(fallbackText);
    if (
      countExtractedFields(fallbackExtracted) > countExtractedFields(extracted) ||
      (countExtractedFields(fallbackExtracted) === countExtractedFields(extracted) && fallbackText.length > rawText.length)
    ) {
      rawText = fallbackText;
      extracted = fallbackExtracted;
    }
  }

  if (!rawText && geminiError) {
    throw geminiError;
  }

  return {
    engine: 'tesseract-ocr',
    rawText,
    extracted,
    structuredJson: toStructuredJson(extracted),
    pdfMeta: null
  };
}

module.exports = {
  ScanServiceError,
  PdfReadError,
  PKWT_FIELD_LABELS,
  parseIndoDateToYmd,
  parsePkwtText,
  toStructuredJson,
  validatePkwtExtraction,
  scanPkwtFile,
  preprocessPngBuffer
};
