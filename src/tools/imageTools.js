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
}
