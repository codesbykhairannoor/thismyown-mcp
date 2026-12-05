import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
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

const SUPPORTED_FORMATS = ['webp', 'avif', 'jpeg', 'png', 'tiff'];

function applyFormat(pipeline, format, quality, lossless = false) {
  switch (format) {
    case 'webp':
      return pipeline.webp({ quality, lossless });
    case 'avif':
      return pipeline.avif({ quality, lossless });
    case 'jpeg':
    case 'jpg':
      return pipeline.jpeg({ quality, mozjpeg: true });
    case 'png':
      return pipeline.png({ compressionLevel: 9, palette: quality < 95 });
    case 'tiff':
      return pipeline.tiff({ quality, compression: 'lzw' });
    default:
      throw new Error(`Unsupported target image format: ${format}`);
  }
}

export function registerImageTools(server) {
  server.registerTool(
    'image_info',
    {
      title: 'Inspect Local Image Metadata',
      description:
        'Read local image dimensions, color space, format, alpha channel, and privacy metadata flags (EXIF/XMP/IPTC) without uploading. Powered by HelpMyIMG engine.',
      inputSchema: {
        inputPath: z.string().describe('Local image file path'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ inputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const meta = await sharp(input.path).metadata();
        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          file: input.path,
          sizeBytes: input.size,
          sizeFormatted: formatBytes(input.size),
          format: meta.format,
          width: meta.width,
          height: meta.height,
          channels: meta.channels,
          space: meta.space,
          hasAlpha: Boolean(meta.hasAlpha),
          densityDpi: meta.density || null,
          orientation: meta.orientation || null,
          privacyFlags: {
            hasExif: Boolean(meta.exif),
            hasIccProfile: Boolean(meta.icc),
            hasIptc: Boolean(meta.iptc),
            hasXmp: Boolean(meta.xmp),
          },
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_compress_convert',
    {
      title: 'Compress & Convert Image',
      description:
        'Convert and compress a local image to WebP, AVIF, JPEG, PNG, or TIFF via libvips (Sharp). Strips EXIF/GPS privacy metadata by default.',
      inputSchema: {
        inputPath: z.string().describe('Local source image path'),
        format: z
          .enum(SUPPORTED_FORMATS)
          .optional()
          .default('webp')
          .describe('Target image format'),
        quality: z.number().int().min(1).max(100).optional().default(82),
        lossless: z.boolean().optional().default(false),
        stripMetadata: z
          .boolean()
          .optional()
          .default(true)
          .describe('Strip EXIF/GPS/camera metadata for privacy (default: true)'),
        outputPath: z.string().optional().describe('Optional destination file path'),
      },
    },
    async ({ inputPath, format, quality, lossless, stripMetadata, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-optimized',
          `.${format}`
        );

        let pipeline = sharp(input.path).rotate(); // auto-orient before stripping EXIF
        if (!stripMetadata) {
          pipeline = pipeline.keepMetadata();
        }
        pipeline = applyFormat(pipeline, format, quality, lossless);

        const info = await pipeline.toFile(outPath);
        const savedBytes = input.size - info.size;
        const savingsPercent =
          input.size > 0 ? Number(((savedBytes / input.size) * 100).toFixed(1)) : 0;

        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          inputPath: input.path,
          outputPath: outPath,
          format: info.format,
          width: info.width,
          height: info.height,
          metadataStripped: stripMetadata,
          beforeBytes: input.size,
          beforeFormatted: formatBytes(input.size),
          afterBytes: info.size,
          afterFormatted: formatBytes(info.size),
          savedBytes,
          savingsPercent,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_resize_crop',
    {
      title: 'Resize, Crop & Transform Image',
      description:
        'Resize, crop, rotate, grayscale, or sharpen a local image completely offline.',
      inputSchema: {
        inputPath: z.string().describe('Local image file path'),
        width: z.number().int().positive().optional().describe('Target width in px'),
        height: z.number().int().positive().optional().describe('Target height in px'),
        fit: z
          .enum(['cover', 'contain', 'fill', 'inside', 'outside'])
          .optional()
          .default('inside'),
        withoutEnlargement: z.boolean().optional().default(true),
        crop: z
          .object({
            left: z.number().int().min(0),
            top: z.number().int().min(0),
            width: z.number().int().positive(),
            height: z.number().int().positive(),
          })
          .optional()
          .describe('Optional pixel extract region before resize'),
        grayscale: z.boolean().optional().default(false),
        rotateDegrees: z.number().optional().describe('Optional clockwise rotation degrees'),
        format: z.enum(SUPPORTED_FORMATS).optional().describe('Optional format override'),
        quality: z.number().int().min(1).max(100).optional().default(85),
        outputPath: z.string().optional(),
      },
    },
    async ({
      inputPath,
      width,
      height,
      fit,
      withoutEnlargement,
      crop,
      grayscale,
      rotateDegrees,
      format,
      quality,
      outputPath,
    }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const srcMeta = await sharp(input.path).metadata();
        const targetFormat =
          format ||
          (SUPPORTED_FORMATS.includes(srcMeta.format) ? srcMeta.format : 'png');
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-edited',
          `.${targetFormat}`
        );

        let pipeline = sharp(input.path);
        if (typeof rotateDegrees === 'number' && rotateDegrees !== 0) {
          pipeline = pipeline.rotate(rotateDegrees);
        } else {
          pipeline = pipeline.rotate();
        }
        if (crop) {
          pipeline = pipeline.extract(crop);
        }
        if (width || height) {
          pipeline = pipeline.resize({
            width,
            height,
            fit,
            withoutEnlargement,
          });
        }
        if (grayscale) {
          pipeline = pipeline.grayscale();
        }

        pipeline = applyFormat(pipeline, targetFormat, quality, false);
        const info = await pipeline.toFile(outPath);

        return ok({
          ok: true,
          outputPath: outPath,
          format: info.format,
          width: info.width,
          height: info.height,
          outputBytes: info.size,
          outputFormatted: formatBytes(info.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_batch_process',
    {
      title: 'Batch Convert & Optimize Images',
      description:
        'Convert, resize, and strip EXIF metadata across multiple local images into an output folder. Free tier supports up to 2 files; ThisMyOwn PRO unlocks unlimited batch processing.',
      inputSchema: {
        inputPaths: z
          .array(z.string())
          .min(1)
          .describe('Array of local image file paths'),
        outputDir: z
          .string()
          .optional()
          .describe('Destination directory for processed images'),
        format: z.enum(SUPPORTED_FORMATS).optional().default('webp'),
        quality: z.number().int().min(1).max(100).optional().default(82),
        maxWidth: z.number().int().positive().optional(),
        stripMetadata: z.boolean().optional().default(true),
      },
    },
    async ({ inputPaths, outputDir, format, quality, maxWidth, stripMetadata }) => {
      try {
        if (inputPaths.length > 2) {
          const gate = await requirePro(
            `Batch image processing of ${inputPaths.length} images (Free limit: 2 images)`
          );
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        const inputs = await resolveSafeInputs(inputPaths);
        const outDir = await resolveSafeOutputDir(
          outputDir,
          inputs[0].path,
          'helpmyimg-batch'
        );

        let totalBefore = 0;
        let totalAfter = 0;
        const results = [];

        for (const item of inputs) {
          const baseName = path.parse(item.path).name;
          const outFile = path.join(outDir, `${baseName}.${format}`);
          let pipeline = sharp(item.path).rotate();
          if (!stripMetadata) pipeline = pipeline.keepMetadata();
          if (maxWidth) {
            pipeline = pipeline.resize({
              width: maxWidth,
              withoutEnlargement: true,
            });
          }
          pipeline = applyFormat(pipeline, format, quality, false);
          const info = await pipeline.toFile(outFile);
          totalBefore += item.size;
          totalAfter += info.size;
          results.push({
            input: path.basename(item.path),
            output: outFile,
            width: info.width,
            height: info.height,
            beforeFormatted: formatBytes(item.size),
            afterFormatted: formatBytes(info.size),
          });
        }

        const savedBytes = totalBefore - totalAfter;
        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          processedCount: results.length,
          outputDir: outDir,
          totalBeforeFormatted: formatBytes(totalBefore),
          totalAfterFormatted: formatBytes(totalAfter),
          savingsPercent:
            totalBefore > 0
              ? Number(((savedBytes / totalBefore) * 100).toFixed(1))
              : 0,
          files: results,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_palette_stats',
    {
      title: 'Extract Dominant Color & Image Stats',
      description:
        'Analyze a local image for dominant hex/RGB color, per-channel statistics, opacity, and entropy — ideal for design tokens and UI engineering agents.',
      inputSchema: {
        inputPath: z.string().describe('Local image file path'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ inputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const [meta, stats] = await Promise.all([
          sharp(input.path).metadata(),
          sharp(input.path).stats(),
        ]);
        const dom = stats.dominant || { r: 0, g: 0, b: 0 };
        const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
        const dominantHex = `#${toHex(dom.r)}${toHex(dom.g)}${toHex(dom.b)}`;

        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          file: input.path,
          width: meta.width,
          height: meta.height,
          format: meta.format,
          isOpaque: stats.isOpaque,
          entropy: Number((stats.entropy || 0).toFixed(3)),
          dominantColor: {
            hex: dominantHex,
            rgb: dom,
          },
          channels: (stats.channels || []).map((c, idx) => ({
            channelIndex: idx,
            min: c.min,
            max: c.max,
            mean: Number(c.mean.toFixed(2)),
            stdev: Number(c.stdev.toFixed(2)),
          })),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_watermark',
    {
      title: 'Stamp Text or Logo Watermark on Image',
      description:
        'Overlay a local logo PNG/WebP OR clean vector text watermark onto an image at any corner or center completely offline.',
      inputSchema: {
        inputPath: z.string().describe('Base local image file path'),
        watermarkText: z.string().optional().describe('Text watermark to render via SVG'),
        watermarkImagePath: z.string().optional().describe('Optional local logo image path'),
        gravity: z
          .enum(['southeast', 'southwest', 'northeast', 'northwest', 'center'])
          .optional()
          .default('southeast'),
        opacity: z.number().min(0.1).max(1).optional().default(0.65),
        fontSize: z.number().int().min(12).max(160).optional().default(32),
        outputPath: z.string().optional(),
      },
    },
    async ({
      inputPath,
      watermarkText,
      watermarkImagePath,
      gravity,
      opacity,
      fontSize,
      outputPath,
    }) => {
      try {
        if (!watermarkText && !watermarkImagePath) {
          return fail('Provide either watermarkText or watermarkImagePath.');
        }

        const input = await resolveSafeInput(inputPath);
        const srcMeta = await sharp(input.path).metadata();
        const targetFormat = SUPPORTED_FORMATS.includes(srcMeta.format)
          ? srcMeta.format
          : 'png';
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-watermarked',
          `.${targetFormat}`
        );

        const { data: baseBuffer, info: baseInfo } = await sharp(input.path)
          .rotate()
          .toBuffer({ resolveWithObject: true });
        const baseW = baseInfo.width || 800;
        const baseH = baseInfo.height || 600;

        let overlayBuffer;
        if (watermarkImagePath) {
          const logo = await resolveSafeInput(watermarkImagePath);
          const maxLogoW = Math.max(24, Math.round(baseW * 0.25));
          const maxLogoH = Math.max(24, Math.round(baseH * 0.25));
          overlayBuffer = await sharp(logo.path)
            .resize({ width: maxLogoW, height: maxLogoH, fit: 'inside', withoutEnlargement: true })
            .png()
            .toBuffer();
        } else {
          const escaped = watermarkText
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          const pad = Math.round(fontSize * 0.6);
          const svgW = Math.max(180, Math.round(escaped.length * fontSize * 0.64) + pad * 2);
          const svgH = fontSize + pad * 2;
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">
  <rect x="4" y="4" width="${svgW - 8}" height="${svgH - 8}" rx="8" fill="rgba(15,23,42,${Math.min(0.55, opacity * 0.65).toFixed(2)})" />
  <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${fontSize}" fill="rgba(255,255,255,${opacity.toFixed(2)})">${escaped}</text>
</svg>`;
          const maxOverlayW = Math.max(32, Math.floor(baseW * 0.92));
          const maxOverlayH = Math.max(24, Math.floor(baseH * 0.92));
          overlayBuffer =
            svgW > maxOverlayW || svgH > maxOverlayH
              ? await sharp(Buffer.from(svg))
                  .resize({ width: maxOverlayW, height: maxOverlayH, fit: 'inside' })
                  .png()
                  .toBuffer()
              : Buffer.from(svg);
        }

        let pipeline = sharp(baseBuffer).composite([{ input: overlayBuffer, gravity }]);
        pipeline = applyFormat(pipeline, targetFormat, 90, false);
        const info = await pipeline.toFile(outPath);

        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          outputPath: outPath,
          format: info.format,
          width: info.width,
          height: info.height,
          outputBytes: info.size,
          outputFormatted: formatBytes(info.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_responsive_srcset',
    {
      title: 'Generate Responsive Web Srcset or Favicon Pack',
      description:
        'Generate multi-width WebP/AVIF responsive images (with ready-to-use <picture> HTML snippet) OR a full favicon PNG pack from one local master image. Free <=3 sizes; ThisMyOwn PRO unlocks unlimited sizes.',
      inputSchema: {
        inputPath: z.string().describe('Master high-resolution local image'),
        preset: z
          .enum(['responsive_web', 'favicon_pack'])
          .optional()
          .default('responsive_web'),
        widths: z
          .array(z.number().int().positive())
          .optional()
          .describe('Custom width list in pixels (defaults: [400,800,1200] for web or [16,32,48,180,192,512] for favicon)'),
        format: z.enum(['webp', 'avif', 'png', 'jpeg']).optional().default('webp'),
        quality: z.number().int().min(1).max(100).optional().default(82),
        outputDir: z.string().optional(),
      },
    },
    async ({ inputPath, preset, widths, format, quality, outputDir }) => {
      try {
        const defaultWidths =
          preset === 'favicon_pack' ? [16, 32, 48] : [400, 800, 1200];
        const targetWidths = widths && widths.length > 0 ? widths : defaultWidths;

        if (targetWidths.length > 3) {
          const gate = await requirePro(
            `Generating ${targetWidths.length} responsive/favicon variants (Free limit: 3 variants)`
          );
          if (!gate.allowed) {
            return fail(gate.upgradeMessage, { proRequired: true });
          }
        }

        const input = await resolveSafeInput(inputPath);
        const outDir = await resolveSafeOutputDir(
          outputDir,
          input.path,
          preset === 'favicon_pack' ? 'favicons' : 'responsive-images'
        );
        const baseName = path.parse(input.path).name;
        const outFormat = preset === 'favicon_pack' ? 'png' : format;

        const generated = [];
        for (const w of targetWidths) {
          const fileName =
            preset === 'favicon_pack'
              ? `icon-${w}x${w}.png`
              : `${baseName}-${w}w.${outFormat}`;
          const fileOut = path.join(outDir, fileName);

          let pipeline = sharp(input.path).rotate();
          if (preset === 'favicon_pack') {
            pipeline = pipeline.resize(w, w, { fit: 'cover' });
          } else {
            pipeline = pipeline.resize({ width: w, withoutEnlargement: true });
          }
          pipeline = applyFormat(pipeline, outFormat, quality, false);
          const info = await pipeline.toFile(fileOut);
          generated.push({
            targetWidth: w,
            fileName,
            path: fileOut,
            actualWidth: info.width,
            actualHeight: info.height,
            sizeFormatted: formatBytes(info.size),
          });
        }

        const htmlSnippet =
          preset === 'favicon_pack'
            ? generated
              .map((g) => `<link rel="icon" type="image/png" sizes="${g.targetWidth}x${g.targetWidth}" href="/${g.fileName}" />`)
              .join('\n')
            : `<img src="/${generated[generated.length - 1].fileName}" srcset="${generated
              .map((g) => `/${g.fileName} ${g.actualWidth}w`)
              .join(', ')}" sizes="(max-width: 768px) 100vw, 1200px" alt="" loading="lazy" decoding="async" />`;

        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          preset,
          outputDir: outDir,
          variants: generated,
          htmlSnippet,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_blur_region',
    {
      title: 'Blur / Censor Sensitive Regions in Image',
      description:
        'Apply Gaussian blur to one or more rectangular bounding boxes (faces, license plates, emails, sensitive balances) in a local image offline.',
      inputSchema: {
        inputPath: z.string().describe('Local image file path'),
        regions: z
          .array(
            z.object({
              left: z.number().int().min(0),
              top: z.number().int().min(0),
              width: z.number().int().positive(),
              height: z.number().int().positive(),
              sigma: z.number().min(2).max(80).optional().default(18),
            })
          )
          .min(1),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, regions, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const srcMeta = await sharp(input.path).metadata();
        const targetFormat = SUPPORTED_FORMATS.includes(srcMeta.format)
          ? srcMeta.format
          : 'png';
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-blurred',
          `.${targetFormat}`
        );

        const { data: baseBuffer, info: baseInfo } = await sharp(input.path)
          .rotate()
          .toBuffer({ resolveWithObject: true });
        const imgW = baseInfo.width || 1;
        const imgH = baseInfo.height || 1;
        const composites = [];

        for (const r of regions) {
          const safeLeft = Math.min(r.left, Math.max(0, imgW - 1));
          const safeTop = Math.min(r.top, Math.max(0, imgH - 1));
          const safeW = Math.min(r.width, imgW - safeLeft);
          const safeH = Math.min(r.height, imgH - safeTop);
          if (safeW <= 0 || safeH <= 0) continue;

          const blurredPatch = await sharp(baseBuffer)
            .extract({ left: safeLeft, top: safeTop, width: safeW, height: safeH })
            .blur(r.sigma ?? 18)
            .toBuffer();
          composites.push({ input: blurredPatch, left: safeLeft, top: safeTop });
        }

        let pipeline = composites.length > 0 ? sharp(baseBuffer).composite(composites) : sharp(baseBuffer);
        pipeline = applyFormat(pipeline, targetFormat, 90, false);
        const info = await pipeline.toFile(outPath);

        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          blurredRegions: composites.length,
          outputPath: outPath,
          width: info.width,
          height: info.height,
          outputFormatted: formatBytes(info.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_fill_background',
    {
      title: 'Fill Transparent Image Background Color',
      description:
        'Flatten transparent PNG/WebP alpha background into a clean solid hex color (e.g. #ffffff or #0f172a) offline.',
      inputSchema: {
        inputPath: z.string().describe('Local PNG/WebP image path'),
        backgroundHex: z.string().optional().default('#ffffff'),
        format: z.enum(SUPPORTED_FORMATS).optional(),
        quality: z.number().int().min(1).max(100).optional().default(90),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, backgroundHex, format, quality, outputPath }) => {
      try {
        const cleaned = backgroundHex.trim().replace(/^#/, '');
        if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
          throw new Error(`Invalid backgroundHex "${backgroundHex}". Expected #RRGGBB.`);
        }
        const bgColor = {
          r: parseInt(cleaned.slice(0, 2), 16),
          g: parseInt(cleaned.slice(2, 4), 16),
          b: parseInt(cleaned.slice(4, 6), 16),
        };

        const input = await resolveSafeInput(inputPath);
        const meta = await sharp(input.path).metadata();
        const targetFormat =
          format || (SUPPORTED_FORMATS.includes(meta.format) ? meta.format : 'png');
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-bg',
          `.${targetFormat}`
        );

        let pipeline = sharp(input.path).rotate().flatten({ background: bgColor });
        pipeline = applyFormat(pipeline, targetFormat, quality, false);
        const info = await pipeline.toFile(outPath);

        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          backgroundHex: `#${cleaned.toLowerCase()}`,
          outputPath: outPath,
          format: info.format,
          width: info.width,
          height: info.height,
          outputFormatted: formatBytes(info.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'image_inspect_metadata',
    {
      title: 'Inspect Detailed EXIF, XMP & AI Metadata Tags',
      description:
        'Deeply inspect EXIF, XMP, ICC, and AI-generation markers (e.g. C2PA, Photoshop, Midjourney, Stable Diffusion) inside a local image before sanitizing.',
      inputSchema: {
        inputPath: z.string().describe('Local image file path'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ inputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const meta = await sharp(input.path).metadata();

        const xmpText = meta.xmp ? meta.xmp.toString('utf8') : '';
        const exifAscii = meta.exif
          ? meta.exif.toString('latin1').replace(/[^\x20-\x7E]+/g, ' ').trim()
          : '';
        const combined = `${xmpText}\n${exifAscii}`;
        const aiMarkers = [
          'c2pa',
          'midjourney',
          'stable diffusion',
          'dall-e',
          'firefly',
          'comfyui',
          'automatic1111',
          'photoshop',
          'illustrator',
          'canva',
          'gpt-image',
        ].filter((tag) => combined.toLowerCase().includes(tag));

        return ok({
          ok: true,
          suiteApp: 'HelpMyIMG (helpmyimg.com)',
          file: input.path,
          format: meta.format,
          dimensions: { width: meta.width, height: meta.height },
          hasExif: Boolean(meta.exif),
          exifBytes: meta.exif?.length || 0,
          hasXmp: Boolean(meta.xmp),
          xmpBytes: meta.xmp?.length || 0,
          hasIptc: Boolean(meta.iptc),
          hasIccProfile: Boolean(meta.icc),
          aiOrSoftwareMarkersDetected: aiMarkers,
          exifPrintableSample: exifAscii ? exifAscii.slice(0, 600) : null,
          xmpSample: xmpText ? xmpText.slice(0, 800) : null,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );
}
