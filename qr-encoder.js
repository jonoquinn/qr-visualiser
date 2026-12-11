/**
 * Vanilla JavaScript ISO/IEC 18004 QR Code Encoder (Versions 1–40, Levels L/M/Q/H).
 * Zero dependencies. Exposes `window.QREncoder` (and `module.exports` for Node verification).
 */
(function (root) {
  'use strict';

  const ALPHANUMERIC_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

  const MODES = {
    NUMERIC: {
      id: 'NUMERIC',
      name: 'Numeric',
      indicator: '0001',
      indicatorVal: 0b0001,
      charCountBits: [10, 12, 14], // V1–9, V10–26, V27–40
    },
    ALPHANUMERIC: {
      id: 'ALPHANUMERIC',
      name: 'Alphanumeric',
      indicator: '0010',
      indicatorVal: 0b0010,
      charCountBits: [9, 11, 13],
    },
    BYTE: {
      id: 'BYTE',
      name: 'Byte',
      indicator: '0100',
      indicatorVal: 0b0100,
      charCountBits: [8, 16, 16],
    },
  };

  const EC_LEVELS = {
    L: { id: 'L', name: 'Level L — 7%', shortName: 'L (7%)', formatBits: 0b01, index: 0 },
    M: { id: 'M', name: 'Level M — 15%', shortName: 'M (15%)', formatBits: 0b00, index: 1 },
    Q: { id: 'Q', name: 'Level Q — 25%', shortName: 'Q (25%)', formatBits: 0b11, index: 2 },
    H: { id: 'H', name: 'Level H — 30%', shortName: 'H (30%)', formatBits: 0b10, index: 3 },
  };

  // ISO/IEC 18004 Table 9: EC codewords per block [ecIndex][version] (index 0 unused)
  const ECC_CODEWORDS_PER_BLOCK = [
    // L
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    // M
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    // Q
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    // H
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  ];

  // ISO/IEC 18004 Table 9: Number of error correction blocks [ecIndex][version] (index 0 unused)
  const NUM_ERROR_CORRECTION_BLOCKS = [
    // L
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    // M
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    // Q
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    // H
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  ];

  // GF(256) lookup tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGaloisField() {
    let val = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = val;
      GF_LOG[val] = i;
      val <<= 1;
      if (val & 0x100) {
        val ^= 0x11d;
      }
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  /**
   * Computes the Reed-Solomon generator polynomial of given degree.
   * Returns coefficients [c_0, c_1, ..., c_{degree-1}] excluding leading 1 (x^degree).
   */
  function rsComputeDivisor(degree) {
    const result = new Uint8Array(degree);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < degree) {
          result[j] ^= result[j + 1];
        }
      }
      root = gfMul(root, 0x02);
    }
    return result;
  }

  /**
   * Computes Reed-Solomon remainder (EC codewords) for a block of data codewords.
   */
  function rsComputeRemainder(data, divisor) {
    const result = new Uint8Array(divisor.length);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ result[0];
      // Shift left by 1
      for (let j = 0; j < result.length - 1; j++) {
        result[j] = result[j + 1];
      }
      result[result.length - 1] = 0;
      for (let j = 0; j < divisor.length; j++) {
        result[j] ^= gfMul(divisor[j], factor);
      }
    }
    return result;
  }

  function toBinary(value, bitLength) {
    return value.toString(2).padStart(bitLength, '0');
  }

  /**
   * Total raw data/EC modules (excluding function patterns) for a given version 1..40.
   */
  function getNumRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) {
        result -= 36;
      }
    }
    return result;
  }

  /**
   * Total data codewords (excluding EC codewords) for version and EC level.
   */
  function getNumDataCodewords(ver, ecLevel) {
    const totalCodewords = Math.floor(getNumRawDataModules(ver) / 8);
    const ecTotal =
      ECC_CODEWORDS_PER_BLOCK[ecLevel.index][ver] *
      NUM_ERROR_CORRECTION_BLOCKS[ecLevel.index][ver];
    return totalCodewords - ecTotal;
  }

  function getCharCountBitLength(ver, mode) {
    if (ver <= 9) return mode.charCountBits[0];
    if (ver <= 26) return mode.charCountBits[1];
    return mode.charCountBits[2];
  }

  /**
   * Automatically detects the most compact QR encoding mode for the input string.
   */
  function detectMode(text) {
    if (/^[0-9]+$/.test(text)) {
      return MODES.NUMERIC;
    }
    let isAlphanumeric = true;
    for (let i = 0; i < text.length; i++) {
      if (ALPHANUMERIC_CHARSET.indexOf(text[i]) === -1) {
        isAlphanumeric = false;
        break;
      }
    }
    if (isAlphanumeric) {
      return MODES.ALPHANUMERIC;
    }
    return MODES.BYTE;
  }

  /**
   * Encodes input text into data bit chunks according to the detected mode.
   * Returns { charCount, chunks: [{ bits, label }], bitString }.
   */
  function encodePayload(text, mode) {
    const chunks = [];
    let charCount = text.length;

    if (mode === MODES.NUMERIC) {
      for (let i = 0; i < text.length; i += 3) {
        const group = text.slice(i, i + 3);
        const bitLen = group.length === 3 ? 10 : group.length === 2 ? 7 : 4;
        const val = parseInt(group, 10);
        const bits = toBinary(val, bitLen);
        chunks.push({ bits, label: `"${group}" → ${val} (${bitLen}b)` });
      }
    } else if (mode === MODES.ALPHANUMERIC) {
      for (let i = 0; i < text.length; i += 2) {
        if (i + 1 < text.length) {
          const c1 = text[i];
          const c2 = text[i + 1];
          const v1 = ALPHANUMERIC_CHARSET.indexOf(c1);
          const v2 = ALPHANUMERIC_CHARSET.indexOf(c2);
          const val = v1 * 45 + v2;
          const bits = toBinary(val, 11);
          chunks.push({ bits, label: `"${c1}${c2}" → ${v1}×45+${v2}=${val} (11b)` });
        } else {
          const c1 = text[i];
          const v1 = ALPHANUMERIC_CHARSET.indexOf(c1);
          const bits = toBinary(v1, 6);
          chunks.push({ bits, label: `"${c1}" → ${v1} (6b)` });
        }
      }
    } else {
      // UTF-8 Byte mode
      const bytes = new TextEncoder().encode(text);
      charCount = bytes.length;
      for (let i = 0; i < bytes.length; i++) {
        const byteVal = bytes[i];
        const bits = toBinary(byteVal, 8);
        const hex = '0x' + byteVal.toString(16).toUpperCase().padStart(2, '0');
        const printable =
          byteVal >= 0x20 && byteVal <= 0x7e
            ? `'${String.fromCharCode(byteVal)}'`
            : 'UTF-8 byte';
        chunks.push({ bits, label: `${printable} (${hex})` });
      }
    }

    const bitString = chunks.map((c) => c.bits).join('');
    return { charCount, chunks, bitString };
  }

  /**
   * Alignment pattern center coordinates for a given version (ISO/IEC 18004 Annex E).
   */
  function getAlignmentPatternPositions(ver) {
    if (ver === 1) return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const step =
      ver === 32
        ? 26
        : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) {
      result.splice(1, 0, pos);
    }
    return result;
  }

  /**
   * Splits data codewords into blocks, computes Reed-Solomon EC codewords,
   * and interleaves them per ISO/IEC 18004 Section 8.6.
   */
  function addEccAndInterleave(dataCodewords, ver, ecLevel) {
    const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecLevel.index][ver];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecLevel.index][ver];
    const rawCodewords = Math.floor(getNumRawDataModules(ver) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);

    const blocks = [];
    const rsDiv = rsComputeDivisor(blockEccLen);
    let offset = 0;
    for (let i = 0; i < numBlocks; i++) {
      const dataLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
      const dataSlice = dataCodewords.slice(offset, offset + dataLen);
      offset += dataLen;
      const ecc = rsComputeRemainder(dataSlice, rsDiv);
      blocks.push({ data: dataSlice, ecc });
    }

    const interleaved = [];
    const maxDataLen = shortBlockLen - blockEccLen + (numShortBlocks < numBlocks ? 1 : 0);
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < numBlocks; b++) {
        if (i < blocks[b].data.length) {
          interleaved.push(blocks[b].data[i]);
        }
      }
    }
    for (let i = 0; i < blockEccLen; i++) {
      for (let b = 0; b < numBlocks; b++) {
        interleaved.push(blocks[b].ecc[i]);
      }
    }
    return new Uint8Array(interleaved);
  }

  /**
   * Builds the base function-pattern matrix for a QR code of the given version.
   */
  function createBaseMatrix(ver) {
    const size = 17 + 4 * ver;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunctionModule(r, c, isDark) {
      modules[r][c] = isDark ? 1 : 0;
      isFunction[r][c] = 1;
    }

    // Timing patterns (row 6 and col 6)
    for (let i = 0; i < size; i++) {
      setFunctionModule(6, i, i % 2 === 0);
      setFunctionModule(i, 6, i % 2 === 0);
    }

    // Finder patterns + 1-module white separators
    function drawFinderPattern(centerR, centerC) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const r = centerR + dy;
          const c = centerC + dx;
          if (r >= 0 && r < size && c >= 0 && c < size) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setFunctionModule(r, c, dist !== 2 && dist !== 4);
          }
        }
      }
    }
    drawFinderPattern(3, 3);
    drawFinderPattern(3, size - 4);
    drawFinderPattern(size - 4, 3);

    // Alignment patterns
    const alignPos = getAlignmentPatternPositions(ver);
    const numAlign = alignPos.length;
    for (let i = 0; i < numAlign; i++) {
      for (let j = 0; j < numAlign; j++) {
        // Skip the 3 corners occupied by finder patterns
        if (
          (i === 0 && j === 0) ||
          (i === 0 && j === numAlign - 1) ||
          (i === numAlign - 1 && j === 0)
        ) {
          continue;
        }
        const cr = alignPos[i];
        const cc = alignPos[j];
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setFunctionModule(cr + dy, cc + dx, dist !== 1);
          }
        }
      }
    }

    // Reserve Format Information areas (dummy 0s for now, overwritten after mask selection)
    drawFormatBits(modules, isFunction, size, EC_LEVELS.M, 0);

    // Version Information (Versions 7–40)
    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) {
        rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      }
      const bits = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = ((bits >>> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunctionModule(b, a, bit);
        setFunctionModule(a, b, bit);
      }
    }

    return { size, modules, isFunction };
  }

  /**
   * Computes and draws the 15-bit BCH(15, 5) Format Information + fixed Dark Module.
   */
  function drawFormatBits(modules, isFunction, size, ecLevel, mask) {
    const data = (ecLevel.formatBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    const bits = ((data << 10) | rem) ^ 0x5412;

    function setFmt(r, c, isDark) {
      modules[r][c] = isDark ? 1 : 0;
      if (isFunction) isFunction[r][c] = 1;
    }

    // Copy 1: around top-left finder
    for (let i = 0; i <= 5; i++) {
      setFmt(i, 8, ((bits >>> i) & 1) !== 0);
    }
    setFmt(7, 8, ((bits >>> 6) & 1) !== 0);
    setFmt(8, 8, ((bits >>> 7) & 1) !== 0);
    setFmt(8, 7, ((bits >>> 8) & 1) !== 0);
    for (let i = 9; i < 15; i++) {
      setFmt(8, 14 - i, ((bits >>> i) & 1) !== 0);
    }

    // Copy 2: top-right and bottom-left
    for (let i = 0; i < 8; i++) {
      setFmt(8, size - 1 - i, ((bits >>> i) & 1) !== 0);
    }
    for (let i = 8; i < 15; i++) {
      setFmt(size - 15 + i, 8, ((bits >>> i) & 1) !== 0);
    }
    // Always-dark module at (4 * ver + 9, 8) = (size - 8, 8)
    setFmt(size - 8, 8, true);
  }

  /**
   * Places the interleaved codewords (and trailing remainder 0-bits) in standard zigzag order.
   */
  function drawCodewords(modules, isFunction, size, codewords) {
    let bitIndex = 0;
    const totalBits = codewords.length * 8;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // Skip vertical timing pattern column
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? size - 1 - vert : vert;
          if (!isFunction[r][c]) {
            let bit = 0;
            if (bitIndex < totalBits) {
              bit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
            }
            modules[r][c] = bit;
            bitIndex++;
          }
        }
      }
    }
  }

  function shouldInvertMask(mask, r, c) {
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

  function applyMask(modules, isFunction, size, mask) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r][c] && shouldInvertMask(mask, r, c)) {
          modules[r][c] ^= 1;
        }
      }
    }
  }

  /**
   * Computes total ISO/IEC 18004 masking penalty score (Rules 1–4).
   */
  function computePenaltyScore(modules, size) {
    let penalty = 0;

    // Rule 1 & Rule 3 helper on a 1D line
    function scoreLine(getCell) {
      let linePenalty = 0;
      let runColor = getCell(0);
      let runLen = 1;
      for (let i = 1; i < size; i++) {
        const cur = getCell(i);
        if (cur === runColor) {
          runLen++;
          if (runLen === 5) {
            linePenalty += 3;
          } else if (runLen > 5) {
            linePenalty += 1;
          }
        } else {
          runColor = cur;
          runLen = 1;
        }
      }

      // Rule 3: Finder-like 11-module patterns 10111010000 or 00001011101
      for (let i = 0; i <= size - 11; i++) {
        const p1 =
          getCell(i) === 1 &&
          getCell(i + 1) === 0 &&
          getCell(i + 2) === 1 &&
          getCell(i + 3) === 1 &&
          getCell(i + 4) === 1 &&
          getCell(i + 5) === 0 &&
          getCell(i + 6) === 1 &&
          getCell(i + 7) === 0 &&
          getCell(i + 8) === 0 &&
          getCell(i + 9) === 0 &&
          getCell(i + 10) === 0;
        const p2 =
          getCell(i) === 0 &&
          getCell(i + 1) === 0 &&
          getCell(i + 2) === 0 &&
          getCell(i + 3) === 0 &&
          getCell(i + 4) === 1 &&
          getCell(i + 5) === 0 &&
          getCell(i + 6) === 1 &&
          getCell(i + 7) === 1 &&
          getCell(i + 8) === 1 &&
          getCell(i + 9) === 0 &&
          getCell(i + 10) === 1;
        if (p1 || p2) {
          linePenalty += 40;
        }
      }
      return linePenalty;
    }

    for (let r = 0; r < size; r++) {
      penalty += scoreLine((c) => modules[r][c]);
    }
    for (let c = 0; c < size; c++) {
      penalty += scoreLine((r) => modules[r][c]);
    }

    // Rule 2: 2×2 blocks of identical color
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 4: Balance of dark and light modules
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        darkCount += modules[r][c];
      }
    }
    const total = size * size;
    const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
    penalty += k * 10;

    return penalty;
  }

  /**
   * Main entry point: encodes text into a complete scannable QR code + exact bitstream breakdown.
   * @param {string} text
   * @param {'L'|'M'|'Q'|'H'} [ecLevelKey='M']
   */
  function encode(text, ecLevelKey) {
    if (typeof text !== 'string' || text.length === 0) {
      throw new Error('Please enter text, digits, or a URL to encode.');
    }

    const ecLevel = EC_LEVELS[(ecLevelKey || 'M').toUpperCase()];
    if (!ecLevel) {
      throw new Error(`Unsupported error correction level: ${ecLevelKey}`);
    }

    // 1. Detect most compact mode & encode payload
    const mode = detectMode(text);
    const payload = encodePayload(text, mode);

    // 2. Select smallest version (1..40) that fits the payload at the chosen EC level
    let version = -1;
    let dataCapacityBits = 0;
    let charCountBitsLen = 0;

    for (let v = 1; v <= 40; v++) {
      const capBits = getNumDataCodewords(v, ecLevel) * 8;
      const ccBits = getCharCountBitLength(v, mode);
      const requiredBits = 4 + ccBits + payload.bitString.length;
      if (requiredBits <= capBits) {
        version = v;
        dataCapacityBits = capBits;
        charCountBitsLen = ccBits;
        break;
      }
    }

    if (version === -1) {
      throw new Error(
        `Input is too long for a Version 40 QR code at ${ecLevel.name}. Try shorter text or a lower error correction level.`
      );
    }

    // 3. Build exact 5-section data bitstream
    const modeIndicatorBits = mode.indicator;
    const charCountBits = toBinary(payload.charCount, charCountBitsLen);
    const encodedDataBits = payload.bitString;

    const usedBitsAfterData = modeIndicatorBits.length + charCountBits.length + encodedDataBits.length;
    const terminatorLen = Math.min(4, dataCapacityBits - usedBitsAfterData);
    const terminatorBits = '0'.repeat(terminatorLen);

    const usedBitsAfterTerminator = usedBitsAfterData + terminatorLen;
    const bitPadLen = (8 - (usedBitsAfterTerminator % 8)) % 8;
    const bitPadBits = '0'.repeat(bitPadLen);

    const paddingChunks = [];
    if (bitPadLen > 0) {
      paddingChunks.push({
        bits: bitPadBits,
        label: `Byte-alignment zero padding (${bitPadLen}b)`,
      });
    }

    const padBytesNeeded = (dataCapacityBits - (usedBitsAfterTerminator + bitPadLen)) / 8;
    const PAD_BYTES = [
      { bits: '11101100', label: 'Pad byte 0xEC (236)' },
      { bits: '00010001', label: 'Pad byte 0x11 (17)' },
    ];
    for (let i = 0; i < padBytesNeeded; i++) {
      paddingChunks.push(PAD_BYTES[i % 2]);
    }
    const paddingBits = paddingChunks.map((c) => c.bits).join('');

    const fullDataBitstream =
      modeIndicatorBits + charCountBits + encodedDataBits + terminatorBits + paddingBits;

    if (fullDataBitstream.length !== dataCapacityBits) {
      throw new Error('Internal bitstream length mismatch.');
    }

    // 4. Pack exact bitstream into data codewords
    const numDataCodewords = dataCapacityBits / 8;
    const dataCodewords = new Uint8Array(numDataCodewords);
    for (let i = 0; i < numDataCodewords; i++) {
      dataCodewords[i] = parseInt(fullDataBitstream.slice(i * 8, i * 8 + 8), 2);
    }

    // 5. Reed-Solomon EC & interleaving
    const finalCodewords = addEccAndInterleave(dataCodewords, version, ecLevel);

    // 6. Matrix construction & zigzag data placement
    const { size, modules, isFunction } = createBaseMatrix(version);
    drawCodewords(modules, isFunction, size, finalCodewords);

    // 7. Evaluate all 8 mask patterns and choose the lowest-penalty mask
    let bestMask = 0;
    let bestPenalty = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      applyMask(modules, isFunction, size, mask);
      drawFormatBits(modules, isFunction, size, ecLevel, mask);
      const penalty = computePenaltyScore(modules, size);
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestMask = mask;
      }
      // Undo mask before next trial
      applyMask(modules, isFunction, size, mask);
    }

    // Apply winning mask & format bits permanently
    applyMask(modules, isFunction, size, bestMask);
    drawFormatBits(modules, isFunction, size, ecLevel, bestMask);

    // Convert matrix rows to plain boolean arrays for consumers
    const matrix = modules.map((row) => Array.from(row, (v) => v === 1));

    const sections = [
      {
        id: 'mode',
        label: 'Mode Indicator',
        bits: modeIndicatorBits,
        chunks: [{ bits: modeIndicatorBits, label: `${mode.name} mode (${modeIndicatorBits})` }],
      },
      {
        id: 'count',
        label: 'Character Count',
        bits: charCountBits,
        chunks: [
          {
            bits: charCountBits,
            label: `${payload.charCount} ${mode === MODES.BYTE ? 'byte' : 'char'}${payload.charCount === 1 ? '' : 's'} (${charCountBitsLen}b)`,
          },
        ],
      },
      {
        id: 'data',
        label: 'Encoded Data',
        bits: encodedDataBits,
        chunks: payload.chunks,
      },
      {
        id: 'terminator',
        label: 'Terminator',
        bits: terminatorBits,
        chunks:
          terminatorLen > 0
            ? [{ bits: terminatorBits, label: `End-of-data marker (${terminatorLen}b)` }]
            : [],
      },
      {
        id: 'padding',
        label: 'Padding',
        bits: paddingBits,
        chunks: paddingChunks,
      },
    ];

    return {
      text,
      mode,
      ecLevel,
      version,
      size,
      mask: bestMask,
      matrix,
      dataCodewords,
      finalCodewords,
      dataCapacityBits,
      charCount: payload.charCount,
      bitstream: fullDataBitstream,
      sections,
    };
  }

  const QREncoder = {
    encode,
    detectMode,
    MODES,
    EC_LEVELS,
    _internal: {
      getNumRawDataModules,
      getNumDataCodewords,
      getAlignmentPatternPositions,
      createBaseMatrix,
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = QREncoder;
  } else {
    root.QREncoder = QREncoder;
  }
})(typeof window !== 'undefined' ? window : globalThis);
