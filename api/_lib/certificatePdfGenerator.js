import zlib from 'zlib';
import QRCode from 'qrcode';
import { PDFDocument, StandardFonts, rgb, PDFRawStream } from 'pdf-lib';
import { CERTIFICATE_TEMPLATE_BASE64 } from './certificateTemplateBase64.js';
import { deriveCertificateId, buildVerificationUrl } from './certificateUtils.js';
import { formatKolkataDate } from './pdfGenerator.js';

// DAKH Official Brand Colors (normalized 0..1 RGB matching template PDF streams)
const COLOR_TEXT_DARK = rgb(0.133, 0.133, 0.133);      // #222222 body copy
const COLOR_TEXT_SLATE = rgb(0.094, 0.129, 0.212);     // #182136 dates & table text
const COLOR_DAKH_PURPLE = rgb(0.384, 0.031, 0.400);    // #620866 brand highlight purple
const COLOR_DAKH_DEEP_PURPLE = rgb(0.188, 0.082, 0.212); // #301536 DAKH EDU SOLUTIONS bold purple

// Page 1 layout metrics (A4 Portrait: 595.28 x 841.89 pt)
const PAGE1_CERT_ID_X = 160;
const PAGE1_CERT_ID_Y = 597.6;
const PAGE1_ISSUE_DATE_X = 160;
const PAGE1_ISSUE_DATE_Y = 570.9;
const PAGE1_HEADER_MAX_WIDTH = 395;

// Page 1 Dynamic Introductory Paragraph Canvas (replaces static MCID 14 & MCID 15)
const PAGE1_INTRO_BOX = {
  x: 39.7,
  maxWidth: 515.3,
  topY: 539.4,
  bottomY: 426.0,
  maxFontSize: 18.5,
  minFontSize: 10.5,
  lineHeightMultiplier: 1.42
};

// Page 2 Exact Measured Table Cell Bounds (Information Column from SMask)
// Vertical borders: [32.6, 86.48, 261.92, 563.31]
// Horizontal borders: [532.20, 504.71, 477.84, 450.97, 424.73, 397.23, 370.36]
const PAGE2_INFO_COL_X = 270.0;
const PAGE2_INFO_COL_MAX_WIDTH = 285.0; // 563.31 - 261.92 - 16.39 padding

const PAGE2_TABLE_ROWS = [
  { key: 'internName', label: 'Intern Name', topY: 532.20, bottomY: 504.71 },
  { key: 'college', label: 'College / Institution', topY: 504.71, bottomY: 477.84 },
  { key: 'domain', label: 'Internship Domain', topY: 477.84, bottomY: 450.97 },
  { key: 'duration', label: 'Internship Duration', topY: 450.97, bottomY: 424.73 },
  { key: 'mode', label: 'Mode of Internship', topY: 424.73, bottomY: 397.23 },
  { key: 'projectTitle', label: 'Project Title', topY: 397.23, bottomY: 370.36 }
];

// Page 2 Exact Purple Corner Bracket Bounds (MCID 15: x 371.22..504.48, y 161.49..294.74)
const PAGE2_QR_BOX = {
  x: 387.22,
  y: 177.49,
  size: 101.25
};

/**
 * Strip static blank-spaced introductory paragraph (MCID 14 and MCID 15) directly from Page 1
 * PDF content stream so the background image stays 100% pristine and we can dynamically flow
 * the complete introductory paragraph with zero overlap or white-box artifacts.
 */
function stripStaticIntroFromPage1(pdfDoc, page1) {
  const contents = page1.node.Contents();
  const streamRefs = [];

  if (contents instanceof PDFRawStream) {
    streamRefs.push(contents);
  } else if (contents && typeof contents.asArray === 'function') {
    for (const ref of contents.asArray()) {
      const obj = pdfDoc.context.lookup(ref);
      if (obj instanceof PDFRawStream) {
        streamRefs.push(obj);
      }
    }
  }

  for (const stream of streamRefs) {
    let wasDeflated = false;
    let text;
    try {
      text = zlib.inflateSync(stream.contents).toString('latin1');
      wasDeflated = true;
    } catch {
      text = stream.contents.toString('latin1');
    }

    if (text.includes('/MCID 14>>BDC') || text.includes('/MCID 15>>BDC')) {
      const cleaned = text
        .replace(/\/P<<\/MCID 14>>BDC[\s\S]*?EMC/g, '')
        .replace(/\/P<<\/MCID 15>>BDC[\s\S]*?EMC/g, '');

      const buf = Buffer.from(cleaned, 'latin1');
      stream.contents = wasDeflated ? zlib.deflateSync(buf) : buf;
    }
  }
}

/**
 * Normalize whitespace and sanitize unsupported WinAnsi glyphs cleanly for Helvetica standard fonts.
 */
function sanitizePdfText(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Tokenize styled runs into word-level tokens while preserving spaces and exact styling.
 */
function tokenizeStyledRuns(runs) {
  const tokens = [];
  for (const run of runs) {
    const parts = run.text.match(/\S+|\s+/g) || [];
    for (const part of parts) {
      tokens.push({
        text: part,
        isSpace: /^\s+$/.test(part),
        bold: Boolean(run.bold),
        color: run.color
      });
    }
  }
  return tokens;
}

/**
 * Wrap styled tokens across lines using actual PDF font width measurements.
 * Never truncates text; handles ultra-long single unbroken strings by breaking safely at character boundary.
 */
function layoutStyledParagraph(tokens, { maxWidth, fontSize, regularFont, boldFont }) {
  const lines = [];
  let currentLine = [];
  let currentWidth = 0;

  const measure = (token) => {
    const font = token.bold ? boldFont : regularFont;
    return font.widthOfTextAtSize(token.text, fontSize);
  };

  const pushCurrentLine = () => {
    // Trim trailing spaces on a line
    while (currentLine.length > 0 && currentLine[currentLine.length - 1].isSpace) {
      currentLine.pop();
    }
    if (currentLine.length > 0) {
      lines.push(currentLine);
    }
    currentLine = [];
    currentWidth = 0;
  };

  for (const token of tokens) {
    // Skip leading whitespace at the start of a new line
    if (currentLine.length === 0 && token.isSpace) {
      continue;
    }

    const tokenWidth = measure(token);

    if (currentWidth + tokenWidth <= maxWidth) {
      currentLine.push(token);
      currentWidth += tokenWidth;
      continue;
    }

    // If token itself is wider than the full line width, break it across characters (never truncate!)
    if (!token.isSpace && tokenWidth > maxWidth) {
      if (currentLine.length > 0) {
        pushCurrentLine();
      }
      const font = token.bold ? boldFont : regularFont;
      let chunk = '';
      for (const ch of token.text) {
        const nextChunk = chunk + ch;
        if (font.widthOfTextAtSize(nextChunk, fontSize) > maxWidth && chunk.length > 0) {
          lines.push([{ text: chunk, isSpace: false, bold: token.bold, color: token.color }]);
          chunk = ch;
        } else {
          chunk = nextChunk;
        }
      }
      if (chunk.length > 0) {
        currentLine = [{ text: chunk, isSpace: false, bold: token.bold, color: token.color }];
        currentWidth = font.widthOfTextAtSize(chunk, fontSize);
      }
      continue;
    }

    // Normal wrap to next line
    pushCurrentLine();
    if (!token.isSpace) {
      currentLine.push(token);
      currentWidth = tokenWidth;
    }
  }

  pushCurrentLine();
  return lines;
}

/**
 * Fit a styled paragraph dynamically into a bounding box by adjusting font size as needed.
 * Returns { fontSize, lineHeight, lines, fits, totalHeight }.
 */
export function fitStyledParagraph(runs, box, { regularFont, boldFont }) {
  const tokens = tokenizeStyledRuns(runs);
  const availableHeight = box.topY - box.bottomY;
  let bestLayout = null;

  for (let size = box.maxFontSize; size >= box.minFontSize; size = +(size - 0.5).toFixed(2)) {
    const lines = layoutStyledParagraph(tokens, {
      maxWidth: box.maxWidth,
      fontSize: size,
      regularFont,
      boldFont
    });
    const lineHeight = size * box.lineHeightMultiplier;
    const totalHeight = lines.length * lineHeight;

    bestLayout = {
      fontSize: size,
      lineHeight,
      lines,
      totalHeight,
      fits: totalHeight <= availableHeight
    };

    if (bestLayout.fits) {
      return bestLayout;
    }
  }

  return bestLayout;
}

/**
 * Wrap plain text into lines for a Page 2 table cell without truncating.
 */
function wrapPlainText(text, maxWidth, font, fontSize) {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];

  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = '';
    }

    // Handle single ultra-long unbroken word without truncating
    if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
      let chunk = '';
      for (const ch of word) {
        if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk.length > 0) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      current = chunk;
    } else {
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
}

/**
 * Dynamically fit text inside a Page 2 table cell (supports 1, 2, or 3 lines, auto font scaling, never truncates).
 */
export function fitTableCellText(text, { maxWidth, cellHeight, font }) {
  const clean = sanitizePdfText(text) || '-';
  const usableHeight = cellHeight - 4; // 2pt top + 2pt bottom safety margin

  // 1. Prefer crisp single-line fit from 11.5pt down to 10pt
  for (let size = 11.5; size >= 10.0; size = +(size - 0.5).toFixed(2)) {
    if (font.widthOfTextAtSize(clean, size) <= maxWidth) {
      return {
        fontSize: size,
        lineHeight: size * 1.15,
        lines: [clean],
        fits: true
      };
    }
  }

  // 2. Wrap onto multiple lines (2 or 3 lines) from 9.5pt down to 6.5pt
  let best = null;
  for (let size = 9.5; size >= 6.5; size = +(size - 0.5).toFixed(2)) {
    const lines = wrapPlainText(clean, maxWidth, font, size);
    const lineHeight = size * 1.18;
    const totalHeight = lines.length * lineHeight;
    const fits = totalHeight <= usableHeight;

    best = { fontSize: size, lineHeight, lines, fits };
    if (fits) return best;
  }

  return best;
}

/**
 * Resolve normalized start/end dates & duration string cleanly.
 */
function resolveCertificateDates(startDate, endDate, durationStr) {
  const formattedStart = startDate ? formatKolkataDate(startDate) : 'N/A';
  const formattedEnd = endDate ? formatKolkataDate(endDate) : 'N/A';

  let cleanDuration = sanitizePdfText(durationStr || '30 Days');
  if (cleanDuration && !/day|month|week/i.test(cleanDuration)) {
    cleanDuration = `${cleanDuration} Days`;
  }

  return {
    formattedStart,
    formattedEnd,
    cleanDuration
  };
}

/**
 * Generate the Official 2-Page DAKH EDU SOLUTIONS Internship Completion Certificate PDF.
 *
 * Features:
 *  - Dynamically derives Certificate ID (`DES/INT/...` -> `DES/CERT/...`) without storing in DB
 *  - Dynamically renders the entire Page 1 introductory paragraph with bold purple highlights,
 *    automatic word wrapping, font-metric width measurement, and auto font scaling (never truncates)
 *  - Dynamically fits all 6 Page 2 Project Verification Annexure table cells (multi-line & scaling)
 *  - Embeds a live HMAC-signed verification QR code centered inside Page 2's purple bracket frame
 *  - Returns validation warnings if any field cannot fit within available space
 */
export async function generateCertificatePdf({
  fullName,
  internNumber,
  college,
  domain,
  mode = 'Online',
  internshipDuration = '30 Days',
  startDate,
  endDate,
  projectTitle,
  issueDate = new Date(),
  registrationId = null,
  verifyBaseUrl = null,
  secretOverride = null
}) {
  // 1. Validate mandatory inputs
  const missing = [];
  if (!sanitizePdfText(fullName)) missing.push('fullName');
  if (!sanitizePdfText(internNumber)) missing.push('internNumber');
  if (!sanitizePdfText(college)) missing.push('college');
  if (!sanitizePdfText(domain)) missing.push('domain');
  if (!sanitizePdfText(projectTitle)) missing.push('projectTitle');

  if (missing.length > 0) {
    throw new Error(`Cannot generate Certificate PDF. Missing required fields: ${missing.join(', ')}`);
  }

  const cleanName = sanitizePdfText(fullName);
  const cleanInternId = sanitizePdfText(internNumber);
  const cleanCollege = sanitizePdfText(college);
  const cleanDomain = sanitizePdfText(domain);
  const cleanMode = sanitizePdfText(mode).toLowerCase().includes('offline')
    ? 'Offline'
    : sanitizePdfText(mode).toLowerCase().includes('hybrid')
      ? 'Hybrid'
      : 'Online';
  const cleanProjectTitle = sanitizePdfText(projectTitle);

  const certificateId = deriveCertificateId(cleanInternId);
  const formattedIssueDate = formatKolkataDate(issueDate || new Date());
  const { formattedStart, formattedEnd, cleanDuration } = resolveCertificateDates(
    startDate,
    endDate,
    internshipDuration
  );

  // 2. Build signed verification URL & QR Code PNG
  const verificationUrl = buildVerificationUrl({
    internId: cleanInternId,
    registrationId,
    baseUrl: verifyBaseUrl,
    secretOverride
  });

  const qrPngBuffer = await QRCode.toBuffer(verificationUrl, {
    type: 'png',
    width: 440,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#301536',
      light: '#FFFFFF'
    }
  });

  // 3. Load 2-page blank certificate template
  const templateBytes = Buffer.from(CERTIFICATE_TEMPLATE_BASE64, 'base64');
  const pdfDoc = await PDFDocument.load(templateBytes);
  const [page1, page2] = pdfDoc.getPages();

  // Strip old static blank-spaced paragraph on Page 1 so dynamic paragraph renders cleanly
  stripStaticIntroFromPage1(pdfDoc, page1);

  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const warnings = [];
  const layoutReport = { page1: {}, page2: {} };

  // =========================================================================
  // PAGE 1: Header Fields (Certificate ID & Date of Issue)
  // =========================================================================
  let certIdFontSize = 15.0;
  while (boldFont.widthOfTextAtSize(certificateId, certIdFontSize) > PAGE1_HEADER_MAX_WIDTH && certIdFontSize > 9) {
    certIdFontSize -= 0.5;
  }
  page1.drawText(certificateId, {
    x: PAGE1_CERT_ID_X,
    y: PAGE1_CERT_ID_Y,
    size: certIdFontSize,
    font: boldFont,
    color: COLOR_DAKH_PURPLE
  });

  page1.drawText(formattedIssueDate, {
    x: PAGE1_ISSUE_DATE_X,
    y: PAGE1_ISSUE_DATE_Y,
    size: 15.0,
    font: regularFont,
    color: COLOR_TEXT_DARK
  });

  // =========================================================================
  // PAGE 1: Dynamic Rich-Text Introductory Paragraph (Mandatory Dynamic Fitting)
  // =========================================================================
  const introRuns = [
    { text: 'This is to certify that ', bold: false, color: COLOR_TEXT_DARK },
    { text: cleanName, bold: true, color: COLOR_DAKH_PURPLE },
    { text: ' has successfully completed an internship in ', bold: false, color: COLOR_TEXT_DARK },
    { text: cleanDomain, bold: true, color: COLOR_DAKH_PURPLE },
    { text: ' at ', bold: false, color: COLOR_TEXT_DARK },
    { text: 'DAKH EDU SOLUTIONS', bold: true, color: COLOR_DAKH_DEEP_PURPLE },
    { text: ' from ', bold: false, color: COLOR_TEXT_DARK },
    { text: formattedStart, bold: true, color: COLOR_TEXT_SLATE },
    { text: ' to ', bold: false, color: COLOR_TEXT_DARK },
    { text: formattedEnd, bold: true, color: COLOR_TEXT_SLATE },
    { text: '.', bold: false, color: COLOR_TEXT_DARK }
  ];

  const introLayout = fitStyledParagraph(introRuns, PAGE1_INTRO_BOX, { regularFont, boldFont });
  layoutReport.page1 = {
    fontSize: introLayout.fontSize,
    lineCount: introLayout.lines.length,
    fits: introLayout.fits
  };

  if (!introLayout.fits) {
    warnings.push(
      `Page 1 introductory paragraph exceeded available vertical space even at ${introLayout.fontSize}pt (${introLayout.lines.length} lines). Please review the student name or domain length.`
    );
  }

  // Vertically balance the paragraph inside the available region [bottomY..topY]
  const availableIntroHeight = PAGE1_INTRO_BOX.topY - PAGE1_INTRO_BOX.bottomY;
  const verticalOffset = Math.max(0, (availableIntroHeight - introLayout.totalHeight) / 2);
  let cursorY = PAGE1_INTRO_BOX.topY - verticalOffset - introLayout.fontSize;

  for (const lineTokens of introLayout.lines) {
    let cursorX = PAGE1_INTRO_BOX.x;
    for (const token of lineTokens) {
      const font = token.bold ? boldFont : regularFont;
      page1.drawText(token.text, {
        x: cursorX,
        y: cursorY,
        size: introLayout.fontSize,
        font,
        color: token.color
      });
      cursorX += font.widthOfTextAtSize(token.text, introLayout.fontSize);
    }
    cursorY -= introLayout.lineHeight;
  }

  // =========================================================================
  // PAGE 2: Project Verification Annexure Table (Dynamic Multi-Line Fitting)
  // =========================================================================
  const rowValues = {
    internName: cleanName,
    college: cleanCollege,
    domain: cleanDomain,
    duration: cleanDuration,
    mode: cleanMode,
    projectTitle: cleanProjectTitle
  };

  for (const row of PAGE2_TABLE_ROWS) {
    const cellHeight = row.topY - row.bottomY;
    const val = rowValues[row.key];
    const isPrimaryBold = row.key === 'internName' || row.key === 'projectTitle';
    const cellFont = isPrimaryBold ? boldFont : regularFont;

    const cellLayout = fitTableCellText(val, {
      maxWidth: PAGE2_INFO_COL_MAX_WIDTH,
      cellHeight,
      font: cellFont
    });

    layoutReport.page2[row.key] = {
      fontSize: cellLayout.fontSize,
      lineCount: cellLayout.lines.length,
      fits: cellLayout.fits
    };

    if (!cellLayout.fits) {
      warnings.push(
        `Page 2 table cell "${row.label}" exceeded available cell height even at ${cellLayout.fontSize}pt (${cellLayout.lines.length} lines). Please shorten the value slightly.`
      );
    }

    // Center the block vertically inside [row.bottomY .. row.topY]
    const totalBlockHeight = cellLayout.lines.length * cellLayout.lineHeight;
    const cellMidY = (row.topY + row.bottomY) / 2;
    const firstBaselineY = cellMidY + totalBlockHeight / 2 - cellLayout.fontSize * 0.88;

    cellLayout.lines.forEach((lineText, idx) => {
      page2.drawText(lineText, {
        x: PAGE2_INFO_COL_X,
        y: firstBaselineY - idx * cellLayout.lineHeight,
        size: cellLayout.fontSize,
        font: cellFont,
        color: row.key === 'internName' ? COLOR_DAKH_DEEP_PURPLE : COLOR_TEXT_SLATE
      });
    });
  }

  // =========================================================================
  // PAGE 2: Embed Verification QR Code inside Purple Corner Brackets
  // =========================================================================
  const qrImage = await pdfDoc.embedPng(qrPngBuffer);
  page2.drawImage(qrImage, {
    x: PAGE2_QR_BOX.x,
    y: PAGE2_QR_BOX.y,
    width: PAGE2_QR_BOX.size,
    height: PAGE2_QR_BOX.size
  });

  // 4. Save PDF
  const pdfBytes = await pdfDoc.save();
  return {
    pdfBuffer: Buffer.from(pdfBytes),
    certificateId,
    internId: cleanInternId,
    verificationUrl,
    issueDate: formattedIssueDate,
    warnings,
    layoutReport
  };
}
