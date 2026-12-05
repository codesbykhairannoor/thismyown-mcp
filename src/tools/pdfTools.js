import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { extractText, extractLinks, getDocumentProxy } from 'unpdf';
import { z } from 'zod';

// Ensure ES2025 Iterator global exists on Node 18/20 before unpdf's pdfjs checks Iterator.prototype
if (typeof globalThis.Iterator === 'undefined') {
  const iterProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
  function IteratorShim() { }
  IteratorShim.prototype = iterProto;
  globalThis.Iterator = IteratorShim;
}
import {
  formatBytes,
  resolveSafeInput,
  resolveSafeInputs,
  resolveSafeOutput,
  resolveSafeOutputDir,
  ok,
  fail,
} from '../lib/security.js';
import { requirePro } from '../lib/license.js';

const execFileAsync = promisify(execFile);

/**
 * Parse page range strings like "1-3, 5, 8-10" into 0-based unique sorted indices.
 */
function parsePageRanges(spec, totalPages) {
  if (!spec || spec.trim().toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const indices = new Set();
  for (const part of spec.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < start || end > totalPages) {
        throw new Error(
          `Invalid page range "${trimmed}". Document has ${totalPages} pages.`
        );
      }
      for (let p = start; p <= end; p += 1) {
        indices.add(p - 1);
      }
    } else if (/^\d+$/.test(trimmed)) {
      const p = Number(trimmed);
      if (p < 1 || p > totalPages) {
        throw new Error(
          `Invalid page number "${trimmed}". Document has ${totalPages} pages.`
        );
      }
      indices.add(p - 1);
    } else {
      throw new Error(
        `Invalid page specification "${trimmed}". Expected e.g. "1-3,5" or "all".`
      );
    }
  }
  if (indices.size === 0) {
    throw new Error('No valid pages selected.');
  }
  return Array.from(indices).sort((a, b) => a - b);
}

async function detectGhostscript() {
  const candidates =
    process.platform === 'win32'
      ? ['gswin64c', 'gswin32c', 'gs']
      : ['gs'];
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 3000 });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

export function registerPdfTools(server) {
  server.registerTool(
    'pdf_info',
    {
      title: 'Inspect PDF Metadata & Pages',
      description:
        'Locally inspect a PDF file (page count, dimensions, file size, metadata) with zero file upload. Powered by HandleMyFile engine.',
      inputSchema: {
        inputPath: z.string().describe('Absolute or workspace path to the local PDF file'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ inputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const bytes = await fs.readFile(input.path);
        const pdfDoc = await PDFDocument.load(bytes, {
          ignoreEncryption: true,
          updateMetadata: false,
        });
        const pages = pdfDoc.getPages();
        const pageSizes = pages.slice(0, 20).map((page, i) => {
          const { width, height } = page.getSize();
          return {
            page: i + 1,
            widthPt: Math.round(width),
            heightPt: Math.round(height),
            rotation: page.getRotation().angle,
          };
        });

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          file: input.path,
          sizeBytes: input.size,
          sizeFormatted: formatBytes(input.size),
          pageCount: pages.length,
          isEncrypted: pdfDoc.isEncrypted,
          metadata: {
            title: pdfDoc.getTitle() || null,
            author: pdfDoc.getAuthor() || null,
            subject: pdfDoc.getSubject() || null,
            creator: pdfDoc.getCreator() || null,
            producer: pdfDoc.getProducer() || null,
            keywords: pdfDoc.getKeywords() || null,
            creationDate: pdfDoc.getCreationDate()?.toISOString() || null,
            modificationDate: pdfDoc.getModificationDate()?.toISOString() || null,
          },
          pageSizesSample: pageSizes,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_merge',
    {
      title: 'Merge Multiple PDFs',
      description:
        'Merge 2 or more local PDF files into a single PDF completely offline. Free tier supports up to 3 files per merge; ThisMyOwn PRO unlocks unlimited files.',
      inputSchema: {
        inputPaths: z
          .array(z.string())
          .min(2)
          .describe('Ordered array of local PDF file paths to merge'),
        outputPath: z
          .string()
          .optional()
          .describe('Optional output PDF path (defaults to <first>-merged.pdf)'),
        stripMetadata: z
          .boolean()
          .optional()
          .default(false)
          .describe('Strip document metadata fields from merged output'),
      },
    },
    async ({ inputPaths, outputPath, stripMetadata }) => {
      try {
        if (inputPaths.length > 3) {
          const gate = await requirePro(
            `Merging ${inputPaths.length} PDF files at once (Free limit: 3 files)`
          );
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        const inputs = await resolveSafeInputs(inputPaths);
        const outPath = await resolveSafeOutput(
          outputPath,
          inputs[0].path,
          '-merged',
          '.pdf'
        );

        const merged = await PDFDocument.create();
        let totalPages = 0;

        for (const item of inputs) {
          const buf = await fs.readFile(item.path);
          const src = await PDFDocument.load(buf);
          const copied = await merged.copyPages(src, src.getPageIndices());
          for (const p of copied) {
            merged.addPage(p);
          }
          totalPages += copied.length;
        }

        if (stripMetadata) {
          merged.setTitle('');
          merged.setAuthor('');
          merged.setSubject('');
          merged.setKeywords([]);
          merged.setCreator('');
          merged.setProducer('ThisMyOwn HandleMyFile MCP');
        }

        const outBytes = await merged.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          inputCount: inputs.length,
          totalPages,
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_split',
    {
      title: 'Split or Extract PDF Pages',
      description:
        'Extract specific pages (e.g. "1-3,5") into one PDF, or split all/selected pages into individual single-page PDFs locally. Free tier extracts up to 10 pages at once; PRO is unlimited.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        pages: z
          .string()
          .optional()
          .default('all')
          .describe('1-based page numbers/ranges, e.g. "1-3,5" or "all"'),
        mode: z
          .enum(['single_pdf', 'per_page'])
          .optional()
          .default('single_pdf')
          .describe('"single_pdf" combines selected pages into one PDF; "per_page" saves one PDF per page into outputDir'),
        outputPath: z
          .string()
          .optional()
          .describe('Output PDF path when mode="single_pdf"'),
        outputDir: z
          .string()
          .optional()
          .describe('Output directory path when mode="per_page"'),
      },
    },
    async ({ inputPath, pages, mode, outputPath, outputDir }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const src = await PDFDocument.load(buf);
        const indices = parsePageRanges(pages, src.getPageCount());

        if (indices.length > 10) {
          const gate = await requirePro(
            `Splitting/extracting ${indices.length} pages (Free limit: 10 pages)`
          );
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        if (mode === 'single_pdf') {
          const outPath = await resolveSafeOutput(
            outputPath,
            input.path,
            '-extracted',
            '.pdf'
          );
          const outDoc = await PDFDocument.create();
          const copied = await outDoc.copyPages(src, indices);
          for (const p of copied) outDoc.addPage(p);
          const outBytes = await outDoc.save({ useObjectStreams: true });
          await fs.writeFile(outPath, outBytes);

          return ok({
            ok: true,
            mode,
            sourcePages: src.getPageCount(),
            extractedPages: indices.map((i) => i + 1),
            outputPath: outPath,
            outputBytes: outBytes.length,
            outputFormatted: formatBytes(outBytes.length),
          });
        }

        const targetDir = await resolveSafeOutputDir(
          outputDir,
          input.path,
          `${path.parse(input.path).name}-pages`
        );
        const outputs = [];
        const baseName = path.parse(input.path).name;
        for (const idx of indices) {
          const pageDoc = await PDFDocument.create();
          const [copiedPage] = await pageDoc.copyPages(src, [idx]);
          pageDoc.addPage(copiedPage);
          const bytes = await pageDoc.save({ useObjectStreams: true });
          const fileOut = path.join(targetDir, `${baseName}-page-${idx + 1}.pdf`);
          await fs.writeFile(fileOut, bytes);
          outputs.push({
            page: idx + 1,
            path: fileOut,
            sizeFormatted: formatBytes(bytes.length),
          });
        }

        return ok({
          ok: true,
          mode,
          outputDir: targetDir,
          filesCreated: outputs.length,
          files: outputs,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_rotate',
    {
      title: 'Rotate PDF Pages',
      description: 'Rotate all or specific pages of a PDF locally by 90, 180, or 270 degrees clockwise.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        angle: z
          .enum(['90', '180', '270'])
          .or(z.literal(90))
          .or(z.literal(180))
          .or(z.literal(270))
          .describe('Clockwise rotation angle in degrees (90, 180, or 270)'),
        pages: z
          .string()
          .optional()
          .default('all')
          .describe('1-based pages to rotate, e.g. "1,3-4" or "all"'),
        outputPath: z.string().optional().describe('Optional output PDF path'),
      },
    },
    async ({ inputPath, angle, pages, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const pdfDoc = await PDFDocument.load(buf);
        const indices = parsePageRanges(pages, pdfDoc.getPageCount());
        const delta = Number(angle);
        const docPages = pdfDoc.getPages();

        for (const idx of indices) {
          const page = docPages[idx];
          const current = page.getRotation().angle || 0;
          page.setRotation(degrees((current + delta) % 360));
        }

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          `-rotated-${delta}`,
          '.pdf'
        );
        const outBytes = await pdfDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          rotatedPages: indices.map((i) => i + 1),
          deltaDegrees: delta,
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_strip_metadata',
    {
      title: 'Strip PDF Metadata (Privacy Sanitizer)',
      description:
        'Remove hidden author, creator, producer, title, keywords, and timestamps from a PDF locally before sharing.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        outputPath: z.string().optional().describe('Optional sanitized PDF path'),
      },
    },
    async ({ inputPath, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const pdfDoc = await PDFDocument.load(buf);

        const removedFields = {
          title: pdfDoc.getTitle() || null,
          author: pdfDoc.getAuthor() || null,
          subject: pdfDoc.getSubject() || null,
          creator: pdfDoc.getCreator() || null,
          producer: pdfDoc.getProducer() || null,
        };

        pdfDoc.setTitle('');
        pdfDoc.setAuthor('');
        pdfDoc.setSubject('');
        pdfDoc.setKeywords([]);
        pdfDoc.setCreator('');
        pdfDoc.setProducer('');
        pdfDoc.setCreationDate(new Date(0));
        pdfDoc.setModificationDate(new Date(0));

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-sanitized',
          '.pdf'
        );
        const outBytes = await pdfDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          strippedPreviousValues: removedFields,
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_compress',
    {
      title: 'Compress & Optimize PDF',
      description:
        'Compress a local PDF file using object stream compaction (always available) or Ghostscript DPI optimization when Ghostscript is installed locally.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        preset: z
          .enum(['structural', 'ebook', 'screen', 'printer'])
          .optional()
          .default('structural')
          .describe('"structural" rewrites clean compressed streams; "ebook"/"screen"/"printer" use local Ghostscript if installed'),
        outputPath: z.string().optional().describe('Optional compressed PDF path'),
      },
    },
    async ({ inputPath, preset, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-compressed',
          '.pdf'
        );

        let engineUsed = 'pdf-lib-object-streams';
        if (preset !== 'structural') {
          const gsBin = await detectGhostscript();
          if (gsBin) {
            const pdfSetting = `/${preset}`;
            await execFileAsync(
              gsBin,
              [
                '-sDEVICE=pdfwrite',
                '-dCompatibilityLevel=1.5',
                `-dPDFSETTINGS=${pdfSetting}`,
                '-dNOPAUSE',
                '-dQUIET',
                '-dBATCH',
                `-sOutputFile=${outPath}`,
                input.path,
              ],
              { timeout: 120_000 }
            );
            engineUsed = `ghostscript (${gsBin} ${pdfSetting})`;
          }
        }

        if (engineUsed === 'pdf-lib-object-streams') {
          const buf = await fs.readFile(input.path);
          const doc = await PDFDocument.load(buf);
          const outBytes = await doc.save({
            useObjectStreams: true,
            addDefaultPage: false,
          });
          await fs.writeFile(outPath, outBytes);
        }

        const outStat = await fs.stat(outPath);
        const savedBytes = input.size - outStat.size;
        const savingsPercent =
          input.size > 0 ? Number(((savedBytes / input.size) * 100).toFixed(1)) : 0;

        return ok({
          ok: true,
          engine: engineUsed,
          beforeBytes: input.size,
          beforeFormatted: formatBytes(input.size),
          afterBytes: outStat.size,
          afterFormatted: formatBytes(outStat.size),
          savedBytes,
          savingsPercent,
          outputPath: outPath,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_text_to_pdf',
    {
      title: 'Generate PDF from Text',
      description:
        'Create a clean paginated A4 PDF locally from plain text content or a local .txt/.md file.',
      inputSchema: {
        text: z.string().min(1).describe('Text content to render into PDF pages'),
        title: z.string().optional().describe('Optional document header/title'),
        fontSize: z.number().min(7).max(32).optional().default(11),
        outputPath: z.string().describe('Destination path for generated PDF'),
      },
    },
    async ({ text, title, fontSize, outputPath }) => {
      try {
        const outPath = await resolveSafeOutput(outputPath, outputPath, '', '.pdf');
        const pdfDoc = await PDFDocument.create();
        const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

        // Sanitize non-WinAnsi Unicode characters (arrows, checkmarks, emoji) for StandardFonts.Helvetica
        const sanitizeWinAnsi = (str) =>
          String(str ?? '')
            .replace(/[\u2192\u2794\u27A1]/g, '->')
            .replace(/\u2190/g, '<-')
            .replace(/[\u2713\u2714\u2705]/g, '[x]')
            .replace(/[\u2717\u2718\u274C]/g, '[ ]')
            .replace(/[\u2022\u25CF\u25AA]/g, '-')
            .replace(/[\u2013\u2014]/g, '-')
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u201C\u201D]/g, '"')
            .replace(/\u2026/g, '...')
            .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');

        const safeTitle = title ? sanitizeWinAnsi(title) : '';
        const safeText = sanitizeWinAnsi(text);

        if (safeTitle) pdfDoc.setTitle(safeTitle);
        pdfDoc.setProducer('ThisMyOwn HandleMyFile MCP');

        const pageWidth = 595.28; // A4 pt
        const pageHeight = 841.89;
        const margin = 50;
        const maxWidth = pageWidth - margin * 2;
        const lineHeight = fontSize * 1.45;

        // Word-wrap paragraphs cleanly
        const wrappedLines = [];
        for (const rawLine of safeText.replace(/\r\n/g, '\n').split('\n')) {
          if (!rawLine.trim()) {
            wrappedLines.push('');
            continue;
          }
          const words = rawLine.split(/\s+/);
          let current = '';
          for (const w of words) {
            const candidate = current ? `${current} ${w}` : w;
            if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
              current = candidate;
            } else {
              if (current) wrappedLines.push(current);
              current = w;
            }
          }
          if (current) wrappedLines.push(current);
        }

        let page = pdfDoc.addPage([pageWidth, pageHeight]);
        let y = pageHeight - margin;

        if (safeTitle) {
          page.drawText(safeTitle, {
            x: margin,
            y,
            size: Math.min(20, fontSize + 5),
            font: boldFont,
            color: rgb(0.08, 0.08, 0.12),
          });
          y -= lineHeight * 1.8;
        }

        for (const line of wrappedLines) {
          if (y < margin + lineHeight) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - margin;
          }
          if (line) {
            page.drawText(line, {
              x: margin,
              y,
              size: fontSize,
              font,
              color: rgb(0.12, 0.12, 0.16),
            });
          }
          y -= lineHeight;
        }

        const outBytes = await pdfDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          pageCount: pdfDoc.getPageCount(),
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_watermark',
    {
      title: 'Add Watermark & Page Numbers to PDF',
      description:
        'Stamp a diagonal text watermark (e.g. CONFIDENTIAL, DRAFT) and/or bottom-right page numbers onto all or selected pages of a local PDF completely offline.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        text: z
          .string()
          .optional()
          .describe('Watermark text to stamp diagonally across pages (e.g. "CONFIDENTIAL")'),
        addPageNumbers: z
          .boolean()
          .optional()
          .default(false)
          .describe('Also stamp page numbers ("1 / N") in the bottom-right footer'),
        opacity: z.number().min(0.05).max(1).optional().default(0.22),
        fontSize: z.number().min(10).max(120).optional().default(46),
        angleDegrees: z.number().min(-90).max(90).optional().default(35),
        pages: z
          .string()
          .optional()
          .default('all')
          .describe('Pages to stamp, e.g. "1-3,5" or "all"'),
        outputPath: z.string().optional(),
      },
    },
    async ({
      inputPath,
      text,
      addPageNumbers,
      opacity,
      fontSize,
      angleDegrees,
      pages,
      outputPath,
    }) => {
      try {
        if ((!text || !text.trim()) && !addPageNumbers) {
          return fail('Provide watermark text and/or set addPageNumbers=true.');
        }

        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const pdfDoc = await PDFDocument.load(buf);
        const totalPages = pdfDoc.getPageCount();
        const indices = parsePageRanges(pages, totalPages);
        const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const docPages = pdfDoc.getPages();

        for (const idx of indices) {
          const page = docPages[idx];
          const { width, height } = page.getSize();

          if (text && text.trim()) {
            const stamp = text.trim();
            const textWidth = boldFont.widthOfTextAtSize(stamp, fontSize);
            const rad = (angleDegrees * Math.PI) / 180;
            const x = width / 2 - (textWidth / 2) * Math.cos(rad);
            const y = height / 2 - (textWidth / 2) * Math.sin(rad);
            page.drawText(stamp, {
              x,
              y,
              size: fontSize,
              font: boldFont,
              color: rgb(0.45, 0.45, 0.5),
              opacity,
              rotate: degrees(angleDegrees),
            });
          }

          if (addPageNumbers) {
            const label = `${idx + 1} / ${totalPages}`;
            const labelWidth = regularFont.widthOfTextAtSize(label, 10);
            page.drawText(label, {
              x: Math.max(24, width - labelWidth - 28),
              y: 22,
              size: 10,
              font: regularFont,
              color: rgb(0.35, 0.35, 0.4),
              opacity: 0.85,
            });
          }
        }

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-watermarked',
          '.pdf'
        );
        const outBytes = await pdfDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          stampedPages: indices.map((i) => i + 1),
          watermarkText: text?.trim() || null,
          addedPageNumbers: Boolean(addPageNumbers),
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_images_to_pdf',
    {
      title: 'Combine Images into Multi-Page PDF',
      description:
        'Convert 1 or more local PNG, JPEG, WebP, or TIFF images into a clean A4 or native-size PDF completely offline. Free tier supports up to 3 images; ThisMyOwn PRO unlocks unlimited images.',
      inputSchema: {
        inputPaths: z
          .array(z.string())
          .min(1)
          .describe('Ordered array of local image file paths'),
        pageSize: z
          .enum(['a4', 'letter', 'fit'])
          .optional()
          .default('a4')
          .describe('"a4" or "letter" centers and scales image cleanly; "fit" matches image dimensions'),
        marginPt: z.number().min(0).max(120).optional().default(28),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPaths, pageSize, marginPt, outputPath }) => {
      try {
        if (inputPaths.length > 3) {
          const gate = await requirePro(
            `Combining ${inputPaths.length} images into PDF (Free limit: 3 images)`
          );
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        const inputs = await resolveSafeInputs(inputPaths);
        const outPath = await resolveSafeOutput(
          outputPath,
          inputs[0].path,
          '-album',
          '.pdf'
        );

        const pdfDoc = await PDFDocument.create();
        pdfDoc.setProducer('ThisMyOwn HandleMyFile MCP');

        for (const item of inputs) {
          // Normalize any image format (WebP/TIFF/PNG/JPEG) through sharp into PNG/JPEG
          const meta = await sharp(item.path).metadata();
          const useJpeg = meta.format === 'jpeg' && !meta.hasAlpha;
          const imgBuffer = useJpeg
            ? await sharp(item.path).rotate().jpeg({ quality: 92 }).toBuffer()
            : await sharp(item.path).rotate().png().toBuffer();

          const embedded = useJpeg
            ? await pdfDoc.embedJpg(imgBuffer)
            : await pdfDoc.embedPng(imgBuffer);

          const imgW = embedded.width;
          const imgH = embedded.height;

          let pageW = imgW;
          let pageH = imgH;
          if (pageSize === 'a4') {
            pageW = imgW > imgH ? 841.89 : 595.28;
            pageH = imgW > imgH ? 595.28 : 841.89;
          } else if (pageSize === 'letter') {
            pageW = imgW > imgH ? 792 : 612;
            pageH = imgW > imgH ? 612 : 792;
          }

          const page = pdfDoc.addPage([pageW, pageH]);
          const availW = Math.max(20, pageW - (pageSize === 'fit' ? 0 : marginPt * 2));
          const availH = Math.max(20, pageH - (pageSize === 'fit' ? 0 : marginPt * 2));
          const scale =
            pageSize === 'fit' ? 1 : Math.min(availW / imgW, availH / imgH);
          const drawW = imgW * scale;
          const drawH = imgH * scale;
          const x = (pageW - drawW) / 2;
          const y = (pageH - drawH) / 2;

          page.drawImage(embedded, { x, y, width: drawW, height: drawH });
        }

        const outBytes = await pdfDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          imageCount: inputs.length,
          pageCount: pdfDoc.getPageCount(),
          pageSize,
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_remove_pages',
    {
      title: 'Remove Pages from PDF',
      description:
        'Delete specific 1-based page numbers or ranges (e.g. "2, 4-6") from a local PDF offline.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        pagesToRemove: z
          .string()
          .min(1)
          .describe('1-based page numbers/ranges to delete, e.g. "2,4-6"'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, pagesToRemove, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const src = await PDFDocument.load(buf);
        const total = src.getPageCount();
        const removeSet = new Set(parsePageRanges(pagesToRemove, total));
        const keepIndices = [];
        for (let i = 0; i < total; i += 1) {
          if (!removeSet.has(i)) keepIndices.push(i);
        }
        if (keepIndices.length === 0) {
          return fail('Cannot remove every page from a PDF document.');
        }

        const outDoc = await PDFDocument.create();
        const copied = await outDoc.copyPages(src, keepIndices);
        for (const p of copied) outDoc.addPage(p);

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-trimmed',
          '.pdf'
        );
        const outBytes = await outDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          originalPages: total,
          removedPages: Array.from(removeSet).map((i) => i + 1),
          remainingPages: outDoc.getPageCount(),
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_organize_reverse',
    {
      title: 'Reorder or Reverse PDF Pages',
      description:
        'Reorder pages using a custom 1-based page list (e.g. [3, 1, 2]) and/or reverse page order completely offline.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        order: z
          .array(z.number().int().positive())
          .optional()
          .describe('Optional 1-based page order array, e.g. [3, 1, 2]'),
        reverse: z
          .boolean()
          .optional()
          .default(false)
          .describe('Reverse resulting page order'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, order, reverse, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const src = await PDFDocument.load(buf);
        const total = src.getPageCount();

        let indices;
        if (order && order.length > 0) {
          indices = order.map((p) => {
            if (p < 1 || p > total) {
              throw new Error(`Invalid page ${p}. Document has ${total} pages.`);
            }
            return p - 1;
          });
        } else {
          indices = Array.from({ length: total }, (_, i) => i);
        }
        if (reverse) indices = [...indices].reverse();

        const outDoc = await PDFDocument.create();
        const copied = await outDoc.copyPages(src, indices);
        for (const p of copied) outDoc.addPage(p);

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          reverse ? '-reversed' : '-reordered',
          '.pdf'
        );
        const outBytes = await outDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          resultingOrder: indices.map((i) => i + 1),
          pageCount: outDoc.getPageCount(),
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_crop',
    {
      title: 'Crop PDF Page Margins',
      description:
        'Trim left/right/top/bottom margins (in PDF points; 72 pt = 1 inch) on all or selected pages locally.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        leftPt: z.number().min(0).optional().default(0),
        rightPt: z.number().min(0).optional().default(0),
        topPt: z.number().min(0).optional().default(0),
        bottomPt: z.number().min(0).optional().default(0),
        pages: z.string().optional().default('all'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, leftPt, rightPt, topPt, bottomPt, pages, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const doc = await PDFDocument.load(buf);
        const docPages = doc.getPages();
        const indices = parsePageRanges(pages, docPages.length);

        for (const idx of indices) {
          const page = docPages[idx];
          const box = page.getCropBox() || page.getMediaBox();
          const newW = Math.max(36, box.width - leftPt - rightPt);
          const newH = Math.max(36, box.height - topPt - bottomPt);
          page.setCropBox(box.x + leftPt, box.y + bottomPt, newW, newH);
          page.setMediaBox(box.x + leftPt, box.y + bottomPt, newW, newH);
        }

        const outPath = await resolveSafeOutput(outputPath, input.path, '-cropped', '.pdf');
        const outBytes = await doc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          croppedPages: indices.map((i) => i + 1),
          marginsPt: { leftPt, rightPt, topPt, bottomPt },
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_resize_pages',
    {
      title: 'Resize PDF Page Dimensions (A4 / Letter / Legal)',
      description:
        'Normalize and scale all pages of a PDF cleanly onto A4, Letter, or Legal paper sizes locally.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        paperSize: z.enum(['a4', 'letter', 'legal']).optional().default('a4'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, paperSize, outputPath }) => {
      try {
        const SIZES = {
          a4: [595.28, 841.89],
          letter: [612, 792],
          legal: [612, 1008],
        };
        const [targetW, targetH] = SIZES[paperSize];
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const src = await PDFDocument.load(buf);
        const outDoc = await PDFDocument.create();
        const embeddedPages = await outDoc.embedPdf(src, src.getPageIndices());

        for (const emb of embeddedPages) {
          const landscape = emb.width > emb.height;
          const pW = landscape ? targetH : targetW;
          const pH = landscape ? targetW : targetH;
          const page = outDoc.addPage([pW, pH]);
          const scale = Math.min(pW / emb.width, pH / emb.height);
          const drawW = emb.width * scale;
          const drawH = emb.height * scale;
          page.drawPage(emb, {
            x: (pW - drawW) / 2,
            y: (pH - drawH) / 2,
            width: drawW,
            height: drawH,
          });
        }

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          `-${paperSize}`,
          '.pdf'
        );
        const outBytes = await outDoc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          paperSize,
          pageCount: outDoc.getPageCount(),
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_redact',
    {
      title: 'Blackout Rectangular Regions in PDF (Visual Overlay)',
      description:
        'Draw opaque black overlay rectangles over specified coordinates (x, y from bottom-left in PDF points). Note: visual overlay only — underlying selectable PDF text streams are not stripped; for irreversible rasterized PII destruction, use https://handlemyfile.com/redact-pdf.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        redactions: z
          .array(
            z.object({
              page: z.number().int().positive().describe('1-based page number'),
              x: z.number().min(0),
              y: z.number().min(0),
              width: z.number().positive(),
              height: z.number().positive(),
            })
          )
          .min(1),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, redactions, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const doc = await PDFDocument.load(buf);
        const pages = doc.getPages();

        for (const r of redactions) {
          if (r.page < 1 || r.page > pages.length) {
            throw new Error(`Invalid page ${r.page}. Document has ${pages.length} pages.`);
          }
          pages[r.page - 1].drawRectangle({
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            color: rgb(0, 0, 0),
          });
        }

        const outPath = await resolveSafeOutput(outputPath, input.path, '-redacted', '.pdf');
        const outBytes = await doc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          redactionMode: 'visual_overlay',
          irreversible: false,
          securityWarning:
            'Opaque black rectangles cover the region visually, but underlying selectable text remains in the PDF stream. For irreversible rasterized PII removal, flatten pages at https://handlemyfile.com/redact-pdf.',
          redactionsApplied: redactions.length,
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_edit_metadata',
    {
      title: 'Edit PDF Document Metadata',
      description:
        'Set or update PDF Title, Author, Subject, Keywords, Creator, and Producer fields completely offline.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        title: z.string().optional(),
        author: z.string().optional(),
        subject: z.string().optional(),
        keywords: z.array(z.string()).optional(),
        creator: z.string().optional(),
        producer: z.string().optional(),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, title, author, subject, keywords, creator, producer, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        const doc = await PDFDocument.load(buf);

        if (title !== undefined) doc.setTitle(title);
        if (author !== undefined) doc.setAuthor(author);
        if (subject !== undefined) doc.setSubject(subject);
        if (keywords !== undefined) doc.setKeywords(keywords);
        if (creator !== undefined) doc.setCreator(creator);
        if (producer !== undefined) doc.setProducer(producer);
        doc.setModificationDate(new Date());

        const outPath = await resolveSafeOutput(outputPath, input.path, '-meta', '.pdf');
        const outBytes = await doc.save({ useObjectStreams: true });
        await fs.writeFile(outPath, outBytes);

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          metadata: {
            title: doc.getTitle() || null,
            author: doc.getAuthor() || null,
            subject: doc.getSubject() || null,
            creator: doc.getCreator() || null,
            producer: doc.getProducer() || null,
            keywords: doc.getKeywords() || null,
          },
          outputPath: outPath,
          outputBytes: outBytes.length,
          outputFormatted: formatBytes(outBytes.length),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'pdf_extract_text',
    {
      title: 'Extract Text & Links from PDF Locally',
      description:
        'Extract selectable text page-by-page and embedded hyperlinks from a local PDF with zero cloud upload. Free tier extracts up to 10 pages; ThisMyOwn PRO unlocks unlimited page extraction.',
      inputSchema: {
        inputPath: z.string().describe('Local PDF file path'),
        pages: z
          .string()
          .optional()
          .default('all')
          .describe('1-based page numbers/ranges, e.g. "1-5" or "all"'),
        includeLinks: z.boolean().optional().default(false),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ inputPath, pages, includeLinks }) => {
      let pdfProxy = null;
      try {
        const input = await resolveSafeInput(inputPath);
        const buf = await fs.readFile(input.path);
        pdfProxy = await getDocumentProxy(Uint8Array.from(buf));

        const extracted = await extractText(pdfProxy, { mergePages: false });
        const totalPages = extracted.totalPages;
        const indices = parsePageRanges(pages, totalPages);

        if (indices.length > 10) {
          const gate = await requirePro(
            `Extracting text from ${indices.length} PDF pages (Free limit: 10 pages)`
          );
          if (!gate.allowed) return fail(gate.upgradeMessage, { proRequired: true });
        }

        const pageResults = indices.map((idx) => ({
          page: idx + 1,
          text: (extracted.text[idx] || '').trim(),
        }));

        let links = undefined;
        if (includeLinks) {
          const linkRes = await extractLinks(pdfProxy);
          links = indices.map((idx) => ({
            page: idx + 1,
            urls: linkRes.links[idx] || [],
          }));
        }

        return ok({
          ok: true,
          suiteApp: 'HandleMyFile (handlemyfile.com)',
          file: input.path,
          totalPages,
          extractedPageCount: pageResults.length,
          pages: pageResults,
          ...(links ? { links } : {}),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      } finally {
        if (pdfProxy && typeof pdfProxy.destroy === 'function') {
          await pdfProxy.destroy().catch(() => { });
        }
      }
    }
  );
}
