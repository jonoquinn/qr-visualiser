(function () {
  'use strict';

  const QUIET_ZONE = 4;

  const SECTION_DESCRIPTIONS = {
    mode: '4-bit identifier specifying Numeric (0001), Alphanumeric (0010), or Byte (0100) encoding.',
    count: 'Binary length of the input (character count, or UTF-8 byte count in Byte mode).',
    data: 'The actual payload bits encoded using the selected compact mode.',
    terminator: 'Up to four 0-bits marking the end of the encoded data stream.',
    padding: 'Zero-bits to align to a byte boundary, followed by alternating 0xEC and 0x11 pad bytes.',
  };

  const formEl = document.getElementById('qr-form');
  const inputEl = document.getElementById('qr-input');
  const ecSelectEl = document.getElementById('ec-select');
  const errorEl = document.getElementById('error-message');
  const outputAreaEl = document.getElementById('output-area');

  const metaModeEl = document.getElementById('meta-mode');
  const metaEcEl = document.getElementById('meta-ec');
  const metaGridEl = document.getElementById('meta-grid');

  const qrStageEl = document.getElementById('qr-stage');
  const qrCaptionEl = document.getElementById('qr-caption');

  const bitstreamSummaryEl = document.getElementById('bitstream-summary');
  const bitstreamContainerEl = document.getElementById('bitstream-container');
  const legendListEl = document.getElementById('legend-list');

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
    outputAreaEl.hidden = true;
  }

  function clearError() {
    errorEl.textContent = '';
    errorEl.hidden = true;
    outputAreaEl.hidden = false;
  }

  /**
   * Renders a crisp, scannable SVG QR code with a 4-module white quiet zone.
   */
  function renderQrSvg(result) {
    const { matrix, size, version, ecLevel, mask } = result;
    const totalSize = size + QUIET_ZONE * 2;
    const svgNS = 'http://www.w3.org/2000/svg';

    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${totalSize} ${totalSize}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute(
      'aria-label',
      `QR code for ${result.text} (Version ${version}, ${size} by ${size} modules, ${ecLevel.name})`
    );
    svg.setAttribute('shape-rendering', 'crispEdges');

    // White background including 4-module quiet zone
    const bg = document.createElementNS(svgNS, 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(totalSize));
    bg.setAttribute('height', String(totalSize));
    bg.setAttribute('fill', '#ffffff');
    svg.appendChild(bg);

    // Combine all dark modules into a single SVG path for razor-sharp rendering
    const pathParts = [];
    for (let r = 0; r < size; r++) {
      const row = matrix[r];
      const y = r + QUIET_ZONE;
      let c = 0;
      while (c < size) {
        if (row[c]) {
          let runEnd = c + 1;
          while (runEnd < size && row[runEnd]) {
            runEnd++;
          }
          const runWidth = runEnd - c;
          pathParts.push(`M${c + QUIET_ZONE} ${y}h${runWidth}v1h-${runWidth}z`);
          c = runEnd;
        } else {
          c++;
        }
      }
    }

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', pathParts.join(''));
    path.setAttribute('fill', '#000000');
    svg.appendChild(path);

    qrStageEl.innerHTML = '';
    qrStageEl.appendChild(svg);

    qrCaptionEl.textContent = `Scannable QR code • 4-module quiet zone • Mask pattern ${mask}`;
  }

  /**
   * Renders the colour-coded binary stream with distinct highlight colours and labels underneath.
   */
  function renderBitstream(result) {
    const { sections, dataCapacityBits } = result;
    const totalBytes = dataCapacityBits / 8;
    bitstreamSummaryEl.textContent = `${dataCapacityBits} bits (${totalBytes} data bytes)`;

    bitstreamContainerEl.innerHTML = '';

    for (const section of sections) {
      if (section.bits.length === 0) continue;

      const sectionEl = document.createElement('div');
      sectionEl.className = `bit-section bit-section--${section.id}`;

      const bitsEl = document.createElement('div');
      bitsEl.className = 'bit-section-bits';

      for (const chunk of section.chunks) {
        const chunkEl = document.createElement('span');
        chunkEl.className = 'bit-chunk';
        chunkEl.textContent = chunk.bits;
        chunkEl.title = chunk.label;
        bitsEl.appendChild(chunkEl);
      }

      const labelEl = document.createElement('div');
      labelEl.className = 'bit-section-label';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = section.label;

      const countSpan = document.createElement('span');
      countSpan.className = 'bit-section-count';
      countSpan.textContent = `(${section.bits.length}b)`;

      labelEl.appendChild(nameSpan);
      labelEl.appendChild(countSpan);

      sectionEl.appendChild(bitsEl);
      sectionEl.appendChild(labelEl);
      bitstreamContainerEl.appendChild(sectionEl);
    }
  }

  /**
   * Renders the colour-coded key explaining each highlighted bitstream section.
   */
  function renderLegend(result) {
    legendListEl.innerHTML = '';

    for (const section of result.sections) {
      const li = document.createElement('li');
      li.className = 'legend-item';

      const swatch = document.createElement('span');
      swatch.className = `legend-swatch legend-swatch--${section.id}`;
      swatch.setAttribute('aria-hidden', 'true');

      const textWrap = document.createElement('div');
      textWrap.className = 'legend-text';

      const titleRow = document.createElement('div');
      titleRow.className = 'legend-title-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'legend-name';
      nameEl.textContent = section.label;

      const bitsEl = document.createElement('span');
      bitsEl.className = 'legend-bits';
      const bitLen = section.bits.length;
      bitsEl.textContent = `${bitLen} ${bitLen === 1 ? 'bit' : 'bits'}`;

      titleRow.appendChild(nameEl);
      titleRow.appendChild(bitsEl);

      const descEl = document.createElement('span');
      descEl.className = 'legend-desc';
      descEl.textContent = SECTION_DESCRIPTIONS[section.id] || '';

      textWrap.appendChild(titleRow);
      textWrap.appendChild(descEl);

      li.appendChild(swatch);
      li.appendChild(textWrap);
      legendListEl.appendChild(li);
    }
  }

  function updateMetadata(result) {
    metaModeEl.textContent = result.mode.name;
    metaEcEl.textContent = result.ecLevel.name;
    metaGridEl.textContent = `Version ${result.version} (${result.size}×${result.size})`;
  }

  function generate() {
    const text = inputEl.value;
    const ecLevel = ecSelectEl.value;

    if (!text) {
      showError('Please enter text, digits, or a URL to encode.');
      return;
    }

    try {
      const result = window.QREncoder.encode(text, ecLevel);
      clearError();
      updateMetadata(result);
      renderQrSvg(result);
      renderBitstream(result);
      renderLegend(result);
    } catch (err) {
      showError(err && err.message ? err.message : 'Unable to encode input.');
    }
  }

  formEl.addEventListener('submit', function (event) {
    event.preventDefault();
    generate();
  });

  ecSelectEl.addEventListener('change', function () {
    if (inputEl.value.length > 0) {
      generate();
    }
  });

  // Render pre-filled default example on initial load
  generate();
})();
