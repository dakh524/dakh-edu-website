import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {
  ACHIEVEMENT_TEMPLATE_PDF_BASE64,
  PLAYFAIR_DISPLAY_ITALIC_TTF_BASE64,
  JOST_REGULAR_TTF_BASE64
} from './achievementCertificateAssets.js';

// Exact template & overlay specifications (A4 landscape, bottom-left PDF origin)
export const ACHIEVEMENT_PDF_SPECS = Object.freeze({
  PAGE_WIDTH: 841.89,
  PAGE_HEIGHT: 595.28,
  NAME_CENTER_X: 420.945,
  NAME_BASELINE_Y: 287,
  NAME_DEFAULT_FONT_SIZE: 35,
  NAME_MIN_FONT_SIZE: 18,
  NAME_MAX_WIDTH: 436,
  NAME_COLOR_HEX: '#57296D',
  META_COLOR_HEX: '#746D77',
  META_FONT_SIZE: 10,
  CERT_ID_X: 140,
  CERT_ID_BASELINE_Y: 88,
  ISSUE_DATE_X: 104,
  ISSUE_DATE_BASELINE_Y: 72
});

const COLOR_NAME_PURPLE = rgb(87 / 255, 41 / 255, 109 / 255); // #57296D
const COLOR_META_SLATE = rgb(116 / 255, 109 / 255, 119 / 255); // #746D77

let cachedTemplateBytes = null;
let cachedPlayfairBytes = null;
let cachedJostBytes = null;

function getPrivateAssetBytes() {
  if (!cachedTemplateBytes) {
    cachedTemplateBytes = Uint8Array.from(Buffer.from(ACHIEVEMENT_TEMPLATE_PDF_BASE64, 'base64'));
  }
  if (!cachedPlayfairBytes) {
    cachedPlayfairBytes = Uint8Array.from(Buffer.from(PLAYFAIR_DISPLAY_ITALIC_TTF_BASE64, 'base64'));
  }
  if (!cachedJostBytes) {
    cachedJostBytes = Uint8Array.from(Buffer.from(JOST_REGULAR_TTF_BASE64, 'base64'));
  }
  return {
    templateBytes: cachedTemplateBytes,
    playfairBytes: cachedPlayfairBytes,
    jostBytes: cachedJostBytes
  };
}

/**
 * Formats a date into exact "DD MMM YYYY" (e.g., "12 Dec 2026") in Asia/Kolkata timezone.
 */
export function formatAchievementIssueDate(inputDate) {
  if (!inputDate) return '';
  if (typeof inputDate === 'string' && /^\d{2}\s[A-Z][a-z]{2}\s\d{4}$/.test(inputDate.trim())) {
    return inputDate.trim();
  }
  const d = inputDate instanceof Date ? inputDate : new Date(inputDate);
  if (Number.isNaN(d.getTime())) return '';

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).formatToParts(d);

  const day = parts.find((p) => p.type === 'day')?.value || '01';
  const month = parts.find((p) => p.type === 'month')?.value || 'Jan';
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  return `${day} ${month} ${year}`;
}

/**
 * Computes horizontally centered position and auto-fitted font size for the candidate name.
 * Preserves the exact spelling of the registered name and ensures width <= 436 pt
 * with font size bounded to [18 pt, 35 pt].
 */
export function computeCandidateNameLayout(font, rawName) {
  const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) {
    throw new Error('Recipient full name is required to generate achievement certificate.');
  }

  let fontSize = ACHIEVEMENT_PDF_SPECS.NAME_DEFAULT_FONT_SIZE;
  let textWidth = font.widthOfTextAtSize(cleanName, fontSize);

  while (
    textWidth > ACHIEVEMENT_PDF_SPECS.NAME_MAX_WIDTH &&
    fontSize > ACHIEVEMENT_PDF_SPECS.NAME_MIN_FONT_SIZE
  ) {
    fontSize = Math.max(
      ACHIEVEMENT_PDF_SPECS.NAME_MIN_FONT_SIZE,
      Math.round((fontSize - 0.5) * 10) / 10
    );
    textWidth = font.widthOfTextAtSize(cleanName, fontSize);
  }

  const x = ACHIEVEMENT_PDF_SPECS.NAME_CENTER_X - textWidth / 2;
  return {
    text: cleanName,
    fontSize,
    textWidth,
    x,
    y: ACHIEVEMENT_PDF_SPECS.NAME_BASELINE_Y
  };
}

/**
 * Generates the personalized Certificate of Achievement PDF by loading the official
 * signed template and overlaying ONLY Candidate Name, Certificate ID, and Issue Date
 * with embedded full Playfair Display Italic & Jost Regular TTF fonts.
 */
export async function generateAchievementCertificatePdf({
  recipientName,
  certificateId,
  issueDate
}) {
  const cleanCertId = String(certificateId || '').trim();
  if (!cleanCertId) {
    throw new Error('Certificate ID is required.');
  }
  const formattedDate = formatAchievementIssueDate(issueDate);
  if (!formattedDate) {
    throw new Error('Valid issue date is required.');
  }

  const { templateBytes, playfairBytes, jostBytes } = getPrivateAssetBytes();
  const pdfDoc = await PDFDocument.load(templateBytes);
  pdfDoc.registerFontkit(fontkit);

  const playfairItalic = await pdfDoc.embedFont(playfairBytes);
  const jostRegular = await pdfDoc.embedFont(jostBytes);

  const page = pdfDoc.getPages()[0];
  const nameLayout = computeCandidateNameLayout(playfairItalic, recipientName);

  // 1. Candidate Name — centered at X=420.945, baseline Y=287, #57296D
  page.drawText(nameLayout.text, {
    x: nameLayout.x,
    y: nameLayout.y,
    size: nameLayout.fontSize,
    font: playfairItalic,
    color: COLOR_NAME_PURPLE
  });

  // 2. Certificate ID (value only) — left-aligned at X=140, baseline Y=88, 10 pt, #746D77
  page.drawText(cleanCertId, {
    x: ACHIEVEMENT_PDF_SPECS.CERT_ID_X,
    y: ACHIEVEMENT_PDF_SPECS.CERT_ID_BASELINE_Y,
    size: ACHIEVEMENT_PDF_SPECS.META_FONT_SIZE,
    font: jostRegular,
    color: COLOR_META_SLATE
  });

  // 3. Issue Date (value only, DD MMM YYYY) — left-aligned at X=104, baseline Y=72, 10 pt, #746D77
  page.drawText(formattedDate, {
    x: ACHIEVEMENT_PDF_SPECS.ISSUE_DATE_X,
    y: ACHIEVEMENT_PDF_SPECS.ISSUE_DATE_BASELINE_Y,
    size: ACHIEVEMENT_PDF_SPECS.META_FONT_SIZE,
    font: jostRegular,
    color: COLOR_META_SLATE
  });

  pdfDoc.setTitle(`DAKH Certificate of Achievement - ${cleanCertId}`);
  pdfDoc.setAuthor('DAKH Edu Solutions');
  pdfDoc.setSubject(`Certificate of Achievement for ${nameLayout.text}`);
  pdfDoc.setCreator('DAKH Growth Hub');

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    metadata: {
      certificateId: cleanCertId,
      recipientName: nameLayout.text,
      issueDate: formattedDate,
      nameFontSize: nameLayout.fontSize,
      nameWidth: Number(nameLayout.textWidth.toFixed(2)),
      nameX: Number(nameLayout.x.toFixed(2)),
      nameY: nameLayout.y
    }
  };
}
