import fs from 'node:fs/promises';
import path from 'node:path';
import bwipjs from 'bwip-js';
import { z } from 'zod';
import {
  formatBytes,
  resolveSafeOutput,
  resolveSafeOutputDir,
  ok,
  fail,
} from '../lib/security.js';
import { requirePro } from '../lib/license.js';

function normalizeHex(hex, fallback) {
  if (!hex) return fallback;
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    throw new Error(`Invalid hex color "${hex}". Expected 6-digit hex like "#111827".`);
  }
  return cleaned.toLowerCase();
}

export function registerQrTools(server) {
  server.registerTool(
    'qr_generate',
    {
      title: 'Generate Local QR Code (PNG / SVG)',
      description:
        'Generate a QR code completely offline as PNG or SVG (supports URLs, Wi-Fi payloads "WIFI:T:WPA;S:ssid;P:pass;;", vCards, plain text). PNG up to scale 8 (~256-512px) is Free; SVG vector export & ultra-HD (>scale 8) require ThisMyOwn PRO. Powered by CreateMy-QR.',
      inputSchema: {
        text: z.string().min(1).describe('Content to encode inside the QR code'),
        format: z
          .enum(['png', 'svg'])
          .optional()
          .default('png')
          .describe('Output format: png (Free) or svg (PRO)'),
        scale: z
          .number()
          .int()
          .min(1)
          .max(24)
          .optional()
          .default(6)
          .describe('Module pixel scale (1-8 Free, >8 PRO)'),
        eclevel: z
          .enum(['L', 'M', 'Q', 'H'])
          .optional()
          .default('M')
          .describe('QR error correction level'),
        fgColor: z.string().optional().default('#000000').describe('Foreground hex color'),
        bgColor: z.string().optional().default('#ffffff').describe('Background hex color'),
        margin: z.number().int().min(0).max(20).optional().default(2),
        outputPath: z
          .string()
          .describe('Destination file path (.png or .svg)'),
      },
    },
    async ({ text, format, scale, eclevel, fgColor, bgColor, margin, outputPath }) => {
      try {
        if (format === 'svg') {
          const gate = await requirePro('QR Vector SVG Export');
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }
        if (scale > 8) {
          const gate = await requirePro(`High-resolution QR scale ${scale} (Free limit: scale 8)`);
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        const barcolor = normalizeHex(fgColor, '000000');
        const backgroundcolor = normalizeHex(bgColor, 'ffffff');
        const outPath = await resolveSafeOutput(
          outputPath,
          outputPath,
          '',
          `.${format}`
        );

        const opts = {
          bcid: 'qrcode',
          text,
          scale,
          eclevel,
          barcolor,
          backgroundcolor,
          paddingwidth: margin,
          paddingheight: margin,
        };

        let bytesWritten = 0;
        let svgSnippet = null;

        if (format === 'svg') {
          const svg = bwipjs.toSVG(opts);
          await fs.writeFile(outPath, svg, 'utf8');
          bytesWritten = Buffer.byteLength(svg, 'utf8');
          svgSnippet = svg.length <= 4000 ? svg : null;
        } else {
          const pngBuffer = await bwipjs.toBuffer(opts);
          await fs.writeFile(outPath, pngBuffer);
          bytesWritten = pngBuffer.length;
        }

        return ok({
          ok: true,
          suiteApp: 'CreateMy-QR (createmy-qr.com)',
          format,
          scale,
          eclevel,
          outputPath: outPath,
          outputBytes: bytesWritten,
          outputFormatted: formatBytes(bytesWritten),
          ...(svgSnippet ? { svgPreviewLength: svgSnippet.length } : {}),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'barcode_generate',
    {
      title: 'Generate Local 1D/2D Barcode',
      description:
        'Generate standard industrial & retail barcodes offline (Code128, EAN-13, UPC-A, Code39, ITF-14, PDF417, DataMatrix, Aztec). PNG is Free; SVG vector export requires ThisMyOwn PRO.',
      inputSchema: {
        text: z.string().min(1).describe('Barcode value to encode'),
        symbology: z
          .enum([
            'code128',
            'ean13',
            'ean8',
            'upca',
            'upce',
            'code39',
            'code93',
            'itf14',
            'pdf417',
            'datamatrix',
            'azteccode',
            'gs1-128',
          ])
          .optional()
          .default('code128'),
        format: z.enum(['png', 'svg']).optional().default('png'),
        includeText: z.boolean().optional().default(true),
        scale: z.number().int().min(1).max(10).optional().default(3),
        heightMm: z.number().min(4).max(60).optional().default(14),
        outputPath: z.string().describe('Destination file path (.png or .svg)'),
      },
    },
    async ({ text, symbology, format, includeText, scale, heightMm, outputPath }) => {
      try {
        if (format === 'svg') {
          const gate = await requirePro('Barcode Vector SVG Export');
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        const outPath = await resolveSafeOutput(
          outputPath,
          outputPath,
          '',
          `.${format}`
        );

        const opts = {
          bcid: symbology,
          text,
          scale,
          height: heightMm,
          includetext: includeText,
          textxalign: 'center',
          backgroundcolor: 'ffffff',
          paddingwidth: 4,
          paddingheight: 4,
        };

        let bytesWritten = 0;
        if (format === 'svg') {
          const svg = bwipjs.toSVG(opts);
          await fs.writeFile(outPath, svg, 'utf8');
          bytesWritten = Buffer.byteLength(svg, 'utf8');
        } else {
          const buf = await bwipjs.toBuffer(opts);
          await fs.writeFile(outPath, buf);
          bytesWritten = buf.length;
        }

        return ok({
          ok: true,
          suiteApp: 'CreateMy-QR (createmy-qr.com)',
          symbology,
          format,
          outputPath: outPath,
          outputBytes: bytesWritten,
          outputFormatted: formatBytes(bytesWritten),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'qr_batch_generate',
    {
      title: 'Batch Generate QR Codes Locally',
      description:
        'Generate multiple QR code files into an output directory locally. Free tier supports up to 3 QR codes per batch; ThisMyOwn PRO unlocks unlimited batch generation + SVG.',
      inputSchema: {
        items: z
          .array(
            z.object({
              filename: z.string().min(1).describe('Output filename without extension'),
              text: z.string().min(1).describe('QR content'),
            })
          )
          .min(1),
        outputDir: z.string().describe('Directory to save generated QR files'),
        format: z.enum(['png', 'svg']).optional().default('png'),
        scale: z.number().int().min(1).max(16).optional().default(5),
      },
    },
    async ({ items, outputDir, format, scale }) => {
      try {
        if (items.length > 3 || format === 'svg') {
          const gate = await requirePro(
            `Batch QR generation (${items.length} items, ${format.toUpperCase()})`
          );
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        const dir = await resolveSafeOutputDir(outputDir, null, 'thismyown-qr-batch');
        const created = [];

        for (const item of items) {
          const safeName = item.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
          const fileOut = path.join(dir, `${safeName}.${format}`);
          const opts = {
            bcid: 'qrcode',
            text: item.text,
            scale,
            eclevel: 'M',
            barcolor: '000000',
            backgroundcolor: 'ffffff',
            paddingwidth: 2,
            paddingheight: 2,
          };
          if (format === 'svg') {
            const svg = bwipjs.toSVG(opts);
            await fs.writeFile(fileOut, svg, 'utf8');
          } else {
            const buf = await bwipjs.toBuffer(opts);
            await fs.writeFile(fileOut, buf);
          }
          created.push(fileOut);
        }

        return ok({
          ok: true,
          suiteApp: 'CreateMy-QR (createmy-qr.com)',
          count: created.length,
          format,
          outputDir: dir,
          files: created,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );
}
