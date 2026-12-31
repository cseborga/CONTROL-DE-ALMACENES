/* Generador de PDF 1.4 sin dependencias externas (A4 vertical, Helvetica / WinAnsiEncoding) */
(function () {
  'use strict';

  // --- Constantes de página y tipografía (puntos PDF, 72 pt = 1 pulgada) ---
  const PAGE_W = 595;                 // A4 vertical ancho
  const PAGE_H = 842;                 // A4 vertical alto
  const MARGIN_L = 40;
  const MARGIN_R = 40;
  const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R; // 515 pt
  const TOP = 800;                    // primera línea de texto
  const BOTTOM_LIMIT = 64;            // por debajo de aquí se abre nueva página
  const FOOTER_RULE_Y = 44;
  const FOOTER_TEXT_Y = 30;

  // Anchos de Helvetica (unidades 1/1000 em) para ASCII imprimible 32..126.
  // Los caracteres Latin-1 superiores usan un ancho aproximado de 556.
  const HELVETICA_WIDTHS = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584
  ];

  const encoder = new TextEncoder(); // Solo se usa con cadenas ASCII (1 byte por carácter)

  /* Codifica texto ASCII a bytes. Para Latin-1 NO se usa TextEncoder porque
     emitiría UTF-8 (2 bytes); los caracteres Latin-1 se escriben uno por byte. */
  function asciiBytes(str) {
    return encoder.encode(str);
  }

  /* Convierte una cadena Latín-1 (cada carácter <= 255) a un arreglo de bytes,
     escribiendo exactamente un byte por carácter. */
  function latin1Bytes(str) {
    const out = new Array(str.length);
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      out[i] = code & 0xFF;
    }
    return out;
  }

  function concatBytes(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], pos);
      pos += parts[i].length;
    }
    return out;
  }

  /* Elimina cualquier referencia a RUC/NIT (nunca debe aparecer en el PDF). */
  function stripTaxId(value) {
    let s = String(value == null ? '' : value).replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
    s = s.replace(/(?:RUC\s*\/\s*NIT|RUC|NIT)\s*[:#=\-.]?\s*[A-Za-z0-9._\-]*/gi, '');
    // Limpia separadores huérfanos dejados por la eliminación anterior.
    let prev;
    do {
      prev = s;
      s = s.replace(/[|·•]\s*[|·•]/g, ' | ');
    } while (s !== prev);
    return s.replace(/^[\s|·•,\-;:]+|[\s|·•,\-;:]+$/g, '');
  }

  /* Convierte texto arbitrario a caracteres Latin-1 imprimibles: elimina RUC/NIT,
     reemplaza caracteres no Latin-1 por equivalente ASCII o '?' (sin escapar aún). */
  function sanitizeText(value) {
    let out = '';
    const s = stripTaxId(value);
    for (let i = 0; i < s.length; i++) {
      const ch = s.charAt(i);
      const code = ch.charCodeAt(0);
      // Saltos de línea y caracteres de control -> espacio
      if (code < 32 || code === 127) { out += ' '; continue; }
      // El rango 0x80..0x9F en WinAnsiEncoding no coincide con Latin-1
      if (code > 126 && code < 160) { out += '?'; continue; }
      if (code > 255) {
        const norm = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
        if (norm && /^[\x20-\x7e]+$/.test(norm)) {
          out += norm;
        } else {
          // Equivalentes comunes de puntuación tipográfica
          const map = {
            '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"',
            '\u2013': '-', '\u2014': '-', '\u2022': '-', '\u00b7': '-',
            '\u20ac': 'EUR', '\u2192': '->', '\u2190': '<-', '\u00d7': 'x'
          };
          out += map[ch] != null ? map[ch] : '?';
        }
        continue;
      }
      out += ch;
    }
    return out;
  }

  /* Escapa paréntesis y barra invertida para cadenas literales de PDF. */
  function escapePdf(str) {
    return String(str).replace(/[\\()]/g, function (m) { return '\\' + m; });
  }

  /* Ancho aproximado de una cadena en puntos para Helvetica. */
  function textWidth(str, size, bold) {
    let units = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      units += c >= 32 && c <= 126 ? HELVETICA_WIDTHS[c - 32] : 556;
    }
    return (units * size / 1000) * (bold ? 1.04 : 1);
  }

  /* Ajuste de línea por palabras, con corte de palabras demasiado largas. */
  function wrapText(str, maxWidth, size, bold) {
    const clean = sanitizeText(str);
    const lines = [];
    const paragraphs = clean.split('\n');
    for (let p = 0; p < paragraphs.length; p++) {
      const words = paragraphs[p].trim().split(/\s+/).filter(Boolean);
      if (!words.length) { lines.push(''); continue; }
      let line = '';
      for (let w = 0; w < words.length; w++) {
        const word = words[w];
        const candidate = line ? line + ' ' + word : word;
        if (textWidth(candidate, size, bold) <= maxWidth) {
          line = candidate;
          continue;
        }
        if (line) { lines.push(line); line = ''; }
        // Si la palabra sola no cabe, se divide por caracteres.
        if (textWidth(word, size, bold) <= maxWidth) {
          line = word;
        } else {
          let chunk = '';
          for (let i = 0; i < word.length; i++) {
            const next = chunk + word.charAt(i);
            if (chunk && textWidth(next, size, bold) > maxWidth) {
              lines.push(chunk);
              chunk = word.charAt(i);
            } else {
              chunk = next;
            }
          }
          line = chunk;
        }
      }
      if (line) lines.push(line);
    }
    return lines.length ? lines : [''];
  }

  function fmt(n) {
    return String(Math.round(n * 100) / 100);
  }

  /* Construye el documento PDF 1.4 a partir de la definición recibida. */
  function buildPdf(doc) {
    const data = doc || {};
    const company = sanitizeText(data.company) || 'MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.';
    const title = sanitizeText(data.title);
    const code = sanitizeText(data.code);
    const subtitle = sanitizeText(data.subtitle);
    const footer = sanitizeText(data.footer);
    const meta = Array.isArray(data.meta) ? data.meta : [];
    const notes = Array.isArray(data.notes) ? data.notes : [];
    const signatures = Array.isArray(data.signatures) ? data.signatures : [];

    const pages = []; // Cada página guarda sus operaciones de dibujo como cadena Latin-1
    let cur = null;
    let y = TOP;

    // --- Primitivas de dibujo sobre la página actual ---
    function text(x, yy, str, size, bold) {
      const font = bold ? '/F2' : '/F1';
      cur.push('BT ' + font + ' ' + fmt(size) + ' Tf 1 0 0 1 ' + fmt(x) + ' ' + fmt(yy) +
        ' Tm (' + escapePdf(str) + ') Tj ET');
    }

    function line(x1, y1, x2, y2, width, gray) {
      cur.push(fmt(width == null ? 0.5 : width) + ' w ' + fmt(gray == null ? 0.7 : gray) +
        ' G ' + fmt(x1) + ' ' + fmt(y1) + ' m ' + fmt(x2) + ' ' + fmt(y2) + ' l S');
    }

    function rectFill(x, yy, w, h, gray) {
      cur.push(fmt(gray) + ' rg ' + fmt(x) + ' ' + fmt(yy) + ' ' + fmt(w) + ' ' + fmt(h) + ' re f');
    }

    function rectStroke(x, yy, w, h, width, gray) {
      cur.push(fmt(width == null ? 0.7 : width) + ' w ' + fmt(gray == null ? 0.5 : gray) +
        ' G ' + fmt(x) + ' ' + fmt(yy) + ' ' + fmt(w) + ' ' + fmt(h) + ' re S');
    }

    // --- Encabezados ---
    const BOX_W = 112;
    const BOX_H = 30;
    const BOX_X = PAGE_W - MARGIN_R - BOX_W;
    const BOX_Y = TOP - BOX_H;
    const LEFT_W = BOX_X - MARGIN_L - 12;

    function drawCodeBox() {
      rectStroke(BOX_X, BOX_Y, BOX_W, BOX_H, 0.8, 0.35);
      rectFill(BOX_X, BOX_Y, BOX_W, BOX_H, 0.96);
      rectStroke(BOX_X, BOX_Y, BOX_W, BOX_H, 0.8, 0.35);
      if (code) {
        const tw = Math.min(textWidth(code, 10, true), BOX_W - 12);
        text(BOX_X + (BOX_W - tw) / 2, BOX_Y + 11, code, 10, true);
      }
    }

    function drawFirstHeader() {
      const ops = [];
      pages.push(ops);
      cur = ops;
      y = TOP;
      const companyLines = wrapText(company, LEFT_W, 13, true).slice(0, 2);
      companyLines.forEach(function (ln) { text(MARGIN_L, y, ln, 13, true); y -= 16; });
      if (title) {
        y -= 2;
        wrapText(title, LEFT_W, 14, true).slice(0, 3).forEach(function (ln) {
          text(MARGIN_L, y, ln, 14, true); y -= 17;
        });
      }
      if (subtitle) {
        y -= 2;
        wrapText(subtitle, LEFT_W, 9, false).slice(0, 3).forEach(function (ln) {
          text(MARGIN_L, y, ln, 9, false); y -= 12;
        });
      }
      drawCodeBox();
      y = Math.min(y, BOX_Y) - 12;
      line(MARGIN_L, y, PAGE_W - MARGIN_R, y, 0.8, 0.4);
      y -= 16;
    }

    function drawContinuationHeader() {
      const ops = [];
      pages.push(ops);
      cur = ops;
      y = TOP;
      text(MARGIN_L, y, company, 10, true);
      if (code) {
        const tw = Math.min(textWidth(code, 9, true), BOX_W - 10);
        text(BOX_X + (BOX_W - tw) / 2, y - 1, code, 9, true);
      }
      y -= 14;
      if (title) text(MARGIN_L, y, title, 9, false);
      y -= 12;
      line(MARGIN_L, y, PAGE_W - MARGIN_R, y, 0.6, 0.5);
      y -= 14;
    }

    function newPage() {
      drawContinuationHeader();
    }

    function ensureSpace(height) {
      if (y - height < BOTTOM_LIMIT) newPage();
    }

    // --- Bloque meta en 2 columnas ---
    const META_GAP = 16;
    const META_COL_W = (CONTENT_W - META_GAP) / 2;
    const META_SIZE = 8;
    const META_LINE_H = 11;

    function metaCellHeight(pair, maxWidth) {
      if (!pair) return META_LINE_H;
      const label = sanitizeText(pair[0]) + ':';
      const value = sanitizeText(pair[1]);
      if (!value) return Math.max(1, wrapText(label, maxWidth, META_SIZE, true).length) * META_LINE_H;
      const labelW = textWidth(label, META_SIZE, true);
      if (labelW + 40 > maxWidth) {
        return (wrapText(label, maxWidth, META_SIZE, true).length +
          wrapText(value, maxWidth, META_SIZE, false).length) * META_LINE_H;
      }
      const valueLines = wrapText(value, maxWidth - labelW - 4, META_SIZE, false);
      return Math.max(1, valueLines.length) * META_LINE_H;
    }

    function drawMetaCell(x, yy, pair, maxWidth) {
      if (!pair) return;
      const label = sanitizeText(pair[0]) + ':';
      const value = sanitizeText(pair[1]);
      let base = yy;
      const labelLines = wrapText(label, maxWidth, META_SIZE, true);
      labelLines.forEach(function (ln) { text(x, base, ln, META_SIZE, true); base -= META_LINE_H; });
      if (!value) return;
      const labelW = textWidth(label, META_SIZE, true);
      if (labelW + 40 > maxWidth) {
        wrapText(value, maxWidth, META_SIZE, false).forEach(function (ln) {
          text(x, base, ln, META_SIZE, false); base -= META_LINE_H;
        });
      } else {
        const valueLines = wrapText(value, maxWidth - labelW - 4, META_SIZE, false);
        // La primera línea continúa junto a la etiqueta en negrita
        if (valueLines[0]) text(x + labelW + 4, yy, valueLines[0], META_SIZE, false);
        for (let i = 1; i < valueLines.length; i++) {
          text(x, base, valueLines[i], META_SIZE, false);
          base -= META_LINE_H;
        }
      }
    }

    function drawMeta() {
      for (let i = 0; i < meta.length; i += 2) {
        const left = meta[i] || null;
        const right = meta[i + 1] || null;
        const h = Math.max(metaCellHeight(left, META_COL_W), metaCellHeight(right, META_COL_W));
        ensureSpace(h + 4);
        drawMetaCell(MARGIN_L, y, left, META_COL_W);
        drawMetaCell(MARGIN_L + META_COL_W + META_GAP, y, right, META_COL_W);
        y -= h + 2;
      }
      if (meta.length) {
        y -= 6;
        line(MARGIN_L, y, PAGE_W - MARGIN_R, y, 0.5, 0.75);
        y -= 14;
      }
    }

    // --- Tabla (ancho de columna proporcional al número de columnas) ---
    const rawColumns = Array.isArray(data.columns) ? data.columns.map(sanitizeText) : [];
    const rows = Array.isArray(data.rows) ? data.rows : [];
    let colCount = rawColumns.length;
    for (let r = 0; r < rows.length; r++) {
      if (Array.isArray(rows[r]) && rows[r].length > colCount) colCount = rows[r].length;
    }
    const columns = [];
    for (let c = 0; c < colCount; c++) columns.push(rawColumns[c] || '');
    const colW = colCount > 0 ? CONTENT_W / colCount : 0;
    const CELL_PAD_X = 3;
    const CELL_PAD_Y = 3;
    const CELL_SIZE = 8;
    const CELL_LINE_H = 10;

    function cellLines(value, bold) {
      return wrapText(value == null ? '' : value, colW - 2 * CELL_PAD_X, CELL_SIZE, bold);
    }

    function drawTableHeader() {
      const hdrLines = columns.map(function (col) { return cellLines(col, true); });
      let maxLines = 1;
      hdrLines.forEach(function (ls) { if (ls.length > maxLines) maxLines = ls.length; });
      const h = maxLines * CELL_LINE_H + 2 * CELL_PAD_Y;
      ensureSpace(h);
      rectFill(MARGIN_L, y - h, CONTENT_W, h, 0.9);
      rectStroke(MARGIN_L, y - h, CONTENT_W, h, 0.6, 0.45);
      for (let c = 0; c < colCount; c++) {
        const x = MARGIN_L + c * colW;
        if (c > 0) line(x, y - h, x, y, 0.5, 0.6);
        let base = y - CELL_PAD_Y - CELL_LINE_H + 2;
        hdrLines[c].forEach(function (ln) {
          if (ln) text(x + CELL_PAD_X, base, ln, CELL_SIZE, true);
          base -= CELL_LINE_H;
        });
      }
      y -= h;
    }

    function drawRows() {
      if (!colCount) return;
      drawTableHeader();
      for (let r = 0; r < rows.length; r++) {
        const row = Array.isArray(rows[r]) ? rows[r] : [];
        const cells = [];
        let maxLines = 1;
        for (let c = 0; c < colCount; c++) {
          const ls = cellLines(row[c] == null ? '' : row[c], false);
          cells.push(ls);
          if (ls.length > maxLines) maxLines = ls.length;
        }
        const h = maxLines * CELL_LINE_H + 2 * CELL_PAD_Y;
        if (y - h < BOTTOM_LIMIT) {
          newPage();
          drawTableHeader();
        }
        rectStroke(MARGIN_L, y - h, CONTENT_W, h, 0.5, 0.7);
        for (let c = 0; c < colCount; c++) {
          const x = MARGIN_L + c * colW;
          if (c > 0) line(x, y - h, x, y, 0.5, 0.7);
          let base = y - CELL_PAD_Y - CELL_LINE_H + 2;
          cells[c].forEach(function (ln) {
            if (ln) text(x + CELL_PAD_X, base, ln, CELL_SIZE, false);
            base -= CELL_LINE_H;
          });
        }
        y -= h;
      }
      y -= 10;
    }

    // --- Notas ---
    function drawNotes() {
      if (!notes.length) return;
      ensureSpace(28);
      text(MARGIN_L, y, 'NOTAS / OBSERVACIONES', 9, true);
      y -= 14;
      for (let i = 0; i < notes.length; i++) {
        const lines = wrapText('- ' + sanitizeText(notes[i]), CONTENT_W - 6, 8.5, false);
        lines.forEach(function (ln) {
          ensureSpace(12);
          if (ln) text(MARGIN_L + 4, y, ln, 8.5, false);
          y -= 11;
        });
        y -= 2;
      }
      y -= 6;
    }

    // --- Líneas de firma ---
    function drawSignatures() {
      if (!signatures.length) return;
      const sigH = 50;
      ensureSpace(sigH + 6);
      const slot = CONTENT_W / signatures.length;
      for (let i = 0; i < signatures.length; i++) {
        const x = MARGIN_L + i * slot + 10;
        const xEnd = MARGIN_L + (i + 1) * slot - 10;
        line(x, y - 16, xEnd, y - 16, 0.6, 0.4);
        const labelLines = wrapText(signatures[i], slot - 20, 8, false).slice(0, 2);
        labelLines.forEach(function (ln, li) {
          text(x, y - 28 - li * 10, ln, 8, false);
        });
      }
      y -= sigH;
    }

    // --- Composición ---
    drawFirstHeader();
    drawMeta();
    drawRows();
    drawNotes();
    drawSignatures();

    // --- Pie de página con numeración "Página N de M" ---
    const total = pages.length;
    for (let i = 0; i < total; i++) {
      cur = pages[i];
      line(MARGIN_L, FOOTER_RULE_Y, PAGE_W - MARGIN_R, FOOTER_RULE_Y, 0.5, 0.75);
      if (footer) {
        let fText = footer;
        while (fText.length > 1 && textWidth(fText + ' ...', 8, false) > 390) {
          fText = fText.slice(0, -1);
        }
        if (fText !== footer) fText += ' ...';
        text(MARGIN_L, FOOTER_TEXT_Y, fText, 8, false);
      }
      const pageLabel = 'Página ' + (i + 1) + ' de ' + total;
      text(PAGE_W - MARGIN_R - textWidth(pageLabel, 8, false), FOOTER_TEXT_Y, pageLabel, 8, false);
    }

    // --- Serialización de objetos PDF con longitudes de stream exactas en bytes ---
    const objects = [];
    objects[1] = asciiBytes('<< /Type /Catalog /Pages 2 0 R >>');
    objects[3] = asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objects[4] = asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

    let nextId = 5;
    const pageIds = [];
    for (let i = 0; i < total; i++) {
      const pageId = nextId++;
      const contentId = nextId++;
      pageIds.push(pageId);
      objects[pageId] = asciiBytes(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + ']' +
        ' /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + contentId + ' 0 R >>'
      );
      // Un byte por carácter: el tamaño del stream es exactamente streamData.length.
      const streamData = latin1Bytes(pages[i].join('\n') + '\n');
      objects[contentId] = concatBytes([
        asciiBytes('<< /Length ' + streamData.length + ' >>\nstream\n'),
        streamData,
        asciiBytes('endstream')
      ]);
    }
    objects[2] = asciiBytes('<< /Type /Pages /Kids [' +
      pageIds.map(function (id) { return id + ' 0 R'; }).join(' ') +
      '] /Count ' + total + ' >>');

    const parts = [];
    // Cabecera PDF 1.4 + comentario binario estándar
    parts.push(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 226, 227, 207, 211, 10]));
    const offsets = new Array(nextId);
    let pos = parts[0].length;
    for (let id = 1; id < nextId; id++) {
      offsets[id] = pos;
      const head = asciiBytes(id + ' 0 obj\n');
      const tail = asciiBytes('\nendobj\n');
      parts.push(head, objects[id], tail);
      pos += head.length + objects[id].length + tail.length;
    }
    const xrefOffset = pos;
    const xref = ['xref\n0 ' + nextId + '\n0000000000 65535 f \n'];
    for (let id = 1; id < nextId; id++) {
      xref.push(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
    }
    xref.push('trailer\n<< /Size ' + nextId + ' /Root 1 0 R >>\nstartxref\n' +
      xrefOffset + '\n%%EOF\n');
    parts.push(asciiBytes(xref.join('')));

    return concatBytes(parts);
  }

  /* Codifica bytes (Uint8Array o Array) a base64 para enviar en /api/attachments. */
  function encodeBase64(bytes) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
      const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      const triple = (b0 << 16) | (b1 << 8) | b2;
      out += alphabet[(triple >> 18) & 63] + alphabet[(triple >> 12) & 63];
      out += (i + 1 < bytes.length) ? alphabet[(triple >> 6) & 63] : '=';
      out += (i + 2 < bytes.length) ? alphabet[triple & 63] : '=';
    }
    return out;
  }

  window.MLPdf = { buildPdf: buildPdf, encodeBase64: encodeBase64 };
})();
