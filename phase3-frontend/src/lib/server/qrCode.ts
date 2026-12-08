/**
 * Pure TypeScript ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1..12).
 * Generates a scannable monochrome SVG data URI with zero external dependencies.
 */

interface QrVersionSpec {
  version: number;
  totalDataCodewords: number;
  eccCodewordsPerBlock: number;
  blocksGroup1: number;
  dataCodewordsGroup1: number;
  blocksGroup2: number;
  dataCodewordsGroup2: number;
  alignmentCoords: number[];
}

// ISO/IEC 18004 ECC Level M parameters for Versions 1..12
const QR_SPECS_M: QrVersionSpec[] = [
  { version: 1, totalDataCodewords: 16, eccCodewordsPerBlock: 10, blocksGroup1: 1, dataCodewordsGroup1: 16, blocksGroup2: 0, dataCodewordsGroup2: 0, alignmentCoords: [] },
  { version: 2, totalDataCodewords: 28, eccCodewordsPerBlock: 16, blocksGroup1: 1, dataCodewordsGroup1: 28, blocksGroup2: 0, dataCodewordsGroup2: 0, alignmentCoords: [6, 18] },
  { version: 3, totalDataCodewords: 44, eccCodewordsPerBlock: 26, blocksGroup1: 1, dataCodewordsGroup1: 44, blocksGroup2: 0, dataCodewordsGroup2: 0, alignmentCoords: [6, 22] },
  { version: 4, totalDataCodewords: 64, eccCodewordsPerBlock: 18, blocksGroup1: 2, dataCodewordsGroup1: 32, blocksGroup2: 0, dataCodewordsGroup2: 0, alignmentCoords: [6, 26] },
  { version: 5, totalDataCodewords: 86, eccCodewordsPerBlock: 24, blocksGroup1: 2, dataCodewordsGroup1: 43, blocksGroup2: 0, dataCodewordsGroup2: 0, alignmentCoords: [6, 30] },
  { version: 6, totalDataCodewords: 108, eccCodewordsPerBlock: 16, blocksGroup1: 4, dataCodewordsGroup1: 27, blocksGroup2: 0, dataCodewordsGroup2: 0, alignmentCoords: [6, 34] },
  { version: 7, totalDataCodewords: 124, eccCodewordsPerBlock: 18, blocksGroup1: 4, dataCodewordsGroup1: 31, blocksGroup2: 0, dataCodewordsGroup2: 0, alignmentCoords: [6, 22, 38] },
  { version: 8, totalDataCodewords: 154, eccCodewordsPerBlock: 22, blocksGroup1: 2, dataCodewordsGroup1: 38, blocksGroup2: 2, dataCodewordsGroup2: 39, alignmentCoords: [6, 24, 42] },
  { version: 9, totalDataCodewords: 182, eccCodewordsPerBlock: 22, blocksGroup1: 3, dataCodewordsGroup1: 36, blocksGroup2: 2, dataCodewordsGroup2: 37, alignmentCoords: [6, 26, 46] },
  { version: 10, totalDataCodewords: 216, eccCodewordsPerBlock: 26, blocksGroup1: 4, dataCodewordsGroup1: 43, blocksGroup2: 1, dataCodewordsGroup2: 44, alignmentCoords: [6, 28, 50] },
  { version: 11, totalDataCodewords: 254, eccCodewordsPerBlock: 30, blocksGroup1: 1, dataCodewordsGroup1: 50, blocksGroup2: 4, dataCodewordsGroup2: 51, alignmentCoords: [6, 30, 54] },
  { version: 12, totalDataCodewords: 290, eccCodewordsPerBlock: 22, blocksGroup1: 6, dataCodewordsGroup1: 36, blocksGroup2: 2, dataCodewordsGroup2: 37, alignmentCoords: [6, 32, 58] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: number[], eccCount: number): number[] {
  const gen = rsGeneratorPoly(eccCount);
  const res = new Array(eccCount).fill(0);
  for (const b of data) {
    const factor = b ^ res[0];
    res.shift();
    res.push(0);
    for (let i = 0; i < eccCount; i++) {
      res[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return res;
}

function selectSpec(byteLength: number): QrVersionSpec {
  for (const spec of QR_SPECS_M) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const totalBitsNeeded = 4 + countBits + byteLength * 8;
    if (totalBitsNeeded <= spec.totalDataCodewords * 8) {
      return spec;
    }
  }
  throw new Error("Input exceeds maximum QR payload size");
}

function buildCodewords(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.totalDataCodewords * 8;
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminatorLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    dataBytes.push(v);
  }
  let padToggle = 0;
  while (dataBytes.length < spec.totalDataCodewords) {
    dataBytes.push(padToggle % 2 === 0 ? 0xec : 0x11);
    padToggle++;
  }

  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < spec.blocksGroup1; i++) {
    const block = dataBytes.slice(offset, offset + spec.dataCodewordsGroup1);
    offset += spec.dataCodewordsGroup1;
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, spec.eccCodewordsPerBlock));
  }
  for (let i = 0; i < spec.blocksGroup2; i++) {
    const block = dataBytes.slice(offset, offset + spec.dataCodewordsGroup2);
    offset += spec.dataCodewordsGroup2;
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, spec.eccCodewordsPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) out.push(block[col]);
    }
  }
  for (let col = 0; col < spec.eccCodewordsPerBlock; col++) {
    for (const block of eccBlocks) {
      out.push(block[col]);
    }
  }
  return out;
}

function drawFinder(modules: number[][], isFunction: boolean[][], row: number, col: number, size: number) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const dark =
        dr >= 0 &&
        dr <= 6 &&
        dc >= 0 &&
        dc <= 6 &&
        (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      modules[r][c] = dark ? 1 : 0;
      isFunction[r][c] = true;
    }
  }
}

function drawAlignment(modules: number[][], isFunction: boolean[][], row: number, col: number) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      modules[row + dr][col + dc] = dark ? 1 : 0;
      isFunction[row + dr][col + dc] = true;
    }
  }
}

function computeFormatBits(eccLevelBits: number, mask: number): number {
  const data = (eccLevelBits << 3) | mask;
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= gen << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const gen = 0b1111100100101;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= gen << (i - 12);
  }
  return (version << 12) | rem;
}

function applyFormatAndVersion(modules: number[][], isFunction: boolean[][], size: number, version: number, mask: number) {
  const format = computeFormatBits(0b00, mask); // 00 = ECC Level M
  for (let i = 0; i <= 5; i++) {
    const bit = (format >>> i) & 1;
    modules[8][i] = bit;
    modules[size - 1 - i][8] = bit;
    isFunction[8][i] = true;
    isFunction[size - 1 - i][8] = true;
  }
  const bit6 = (format >>> 6) & 1;
  modules[8][7] = bit6;
  modules[size - 7][8] = bit6;
  isFunction[8][7] = true;
  isFunction[size - 7][8] = true;

  const bit7 = (format >>> 7) & 1;
  modules[8][8] = bit7;
  modules[8][size - 8] = bit7;
  isFunction[8][8] = true;
  isFunction[8][size - 8] = true;

  const bit8 = (format >>> 8) & 1;
  modules[7][8] = bit8;
  modules[8][size - 7] = bit8;
  isFunction[7][8] = true;
  isFunction[8][size - 7] = true;

  for (let i = 9; i < 15; i++) {
    const bit = (format >>> i) & 1;
    modules[14 - i][8] = bit;
    modules[8][size - 15 + i] = bit;
    isFunction[14 - i][8] = true;
    isFunction[8][size - 15 + i] = true;
  }

  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      modules[r][c] = bit;
      modules[c][r] = bit;
      isFunction[r][c] = true;
      isFunction[c][r] = true;
    }
  }
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penaltyScore(modules: number[][], size: number): number {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  return score;
}

export function encodeQrMatrix(text: string): number[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = selectSpec(bytes.length);
  const codewords = buildCodewords(bytes, spec);
  const size = spec.version * 4 + 17;

  const baseModules = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const isFunction = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));

  drawFinder(baseModules, isFunction, 0, 0, size);
  drawFinder(baseModules, isFunction, 0, size - 7, size);
  drawFinder(baseModules, isFunction, size - 7, 0, size);

  for (let i = 8; i < size - 8; i++) {
    const bit = i % 2 === 0 ? 1 : 0;
    baseModules[6][i] = bit;
    baseModules[i][6] = bit;
    isFunction[6][i] = true;
    isFunction[i][6] = true;
  }

  for (const r of spec.alignmentCoords) {
    for (const c of spec.alignmentCoords) {
      if (!isFunction[r][c]) {
        drawAlignment(baseModules, isFunction, r, c);
      }
    }
  }

  // Dark module & reserve format/version areas
  baseModules[4 * spec.version + 9][8] = 1;
  isFunction[4 * spec.version + 9][8] = true;
  applyFormatAndVersion(baseModules, isFunction, size, spec.version, 0);

  // Place data bits in zig-zag columns
  const allBits: number[] = [];
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) allBits.push((cw >>> b) & 1);
  }
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = right + dc;
        if (!isFunction[r][c]) {
          baseModules[r][c] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row) => [...row]);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r][c] && maskCondition(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    applyFormatAndVersion(candidate, isFunction, size, spec.version, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  applyFormatAndVersion(bestGrid, isFunction, size, spec.version, bestMask);
  return bestGrid;
}

export function encodeQrSvgDataUri(text: string): string {
  const grid = encodeQrMatrix(text);
  const size = grid.length;
  const quiet = 4;
  const total = size + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join("")}" fill="#111111"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}
