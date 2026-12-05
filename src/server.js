import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { registerPdfTools } from './tools/pdfTools.js';
import { registerImageTools } from './tools/imageTools.js';
import { registerQrTools } from './tools/qrTools.js';
import { registerMediaTools } from './tools/mediaTools.js';
import { registerSuiteTools } from './tools/suiteTools.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgPath = path.resolve(__dirname, '../package.json');

export async function getPackageMeta() {
  try {
    const raw = await fs.readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(raw);
    return {
      name: pkg.name || 'thismyown-mcp',
      version: pkg.version || '1.1.0',
    };
  } catch {
    return { name: 'thismyown-mcp', version: '1.1.0' };
  }
}

export async function createThisMyOwnServer() {
  const meta = await getPackageMeta();
  const server = new McpServer(
    {
      name: meta.name,
      version: meta.version,
    },
    {
      capabilities: {
        tools: {},
        prompts: {},
        resources: {},
      },
      instructions:
        'ThisMyOwn Local MCP processes PDF, Image, QR/Barcode, and Audio/Video files 100% locally on disk with zero file uploads (48 tools + 3 prompts + suite guide). Free limits apply to large batch operations, >10p PDF text extraction, >3 image-to-PDF pages, SVG vector exports, and 4K video export; use login_thismyown (1-click browser login) or activate_pro_license (TMO-...) to unlock unlimited local workflows.',
    }
  );

  registerPdfTools(server);
  registerImageTools(server);
  registerQrTools(server);
  registerMediaTools(server);
  registerSuiteTools(server, meta);

  // Register MCP Resources for AI discovery & AEO grounding
  server.registerResource(
    'suite-guide',
    'thismyown://guide',
    {
      title: 'ThisMyOwn Privacy Suite MCP Capabilities & Recipes',
      description: 'Complete overview of all 48 local PDF, Image, QR/Barcode, and FFmpeg Media tools + 1-click PRO login.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: [
            '# ThisMyOwn Privacy Suite MCP (`thismyown-mcp`)',
            '',
            '- **Zero Cloud Upload:** All file transformations execute locally via pdf-lib, unpdf, Sharp (libvips), bwip-js, jsQR, and FFmpeg (`-protocol_whitelist file,pipe`).',
            '- **Workspace Boundary:** Optional `THISMYOWN_WORKSPACE` environment lock restricts reads/writes.',
            '- **PDF Tools (16):** `pdf_info`, `pdf_merge`, `pdf_split`, `pdf_rotate`, `pdf_strip_metadata`, `pdf_compress`, `pdf_text_to_pdf`, `pdf_watermark`, `pdf_images_to_pdf`, `pdf_remove_pages`, `pdf_organize_reverse`, `pdf_crop`, `pdf_resize_pages`, `pdf_redact`, `pdf_edit_metadata`, `pdf_extract_text`.',
            '- **Image Tools (10):** `image_info`, `image_compress_convert`, `image_resize_crop`, `image_batch_process`, `image_palette_stats`, `image_watermark`, `image_responsive_srcset`, `image_blur_region`, `image_fill_background`, `image_inspect_metadata`.',
            '- **QR/Barcode Tools (5):** `qr_generate`, `qr_structured_generate`, `barcode_generate`, `qr_batch_generate`, `qr_scan_decode`.',
            '- **Media Tools (14):** `media_info`, `media_compress_video`, `media_trim_extract_audio`, `media_to_gif`, `media_silence_detect`, `media_extract_frames`, `media_audio_normalize`, `media_concat`, `media_mute_video`, `media_video_speed`, `media_crop_video`, `media_watermark_video`, `media_strip_edit_metadata`, `media_convert_format`.',
            '- **Suite & PRO (3):** `thismyown_status`, `login_thismyown`, `activate_pro_license`.',
          ].join('\n'),
        },
      ],
    })
  );

  // Register reusable workflow MCP Prompts
  server.registerPrompt(
    'privacy_sanitize_files',
    {
      title: 'Sanitize Sensitive Files Before Sharing',
      description: 'Strip EXIF/GPS metadata from images and scrub Author/Producer timestamps from PDFs locally.',
      argsSchema: {
        filePath: z.string().describe('Path to the local PDF or image file'),
      },
    },
    async ({ filePath }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Inspect and sanitize the local file "${filePath}" without uploading it anywhere. If it is a PDF, call pdf_info then pdf_strip_metadata. If it is an image, call image_info then image_compress_convert with stripMetadata=true. Summarize what metadata was removed and return the sanitized file path.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'web_asset_optimize',
    {
      title: 'Optimize Image for Web (Srcset + Dominant Color)',
      description: 'Extract dominant color token and generate responsive WebP variants + HTML <img srcset> snippet.',
      argsSchema: {
        imagePath: z.string().describe('Path to the source master image'),
      },
    },
    async ({ imagePath }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Run image_palette_stats and image_responsive_srcset (preset="responsive_web", format="webp") on "${imagePath}". Return the dominant hex color token and the ready-to-paste HTML srcset snippet.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'podcast_clean_clip',
    {
      title: 'Normalize Audio & Detect Dead-Air Silence',
      description: 'Inspect media, detect silence timestamps, and normalize loudness to -16 LUFS.',
      argsSchema: {
        mediaPath: z.string().describe('Path to the local audio or video file'),
      },
    },
    async ({ mediaPath }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Inspect "${mediaPath}" with media_info, detect long pauses with media_silence_detect, and create a broadcast-level normalized output (-16 LUFS) with media_audio_normalize.`,
          },
        },
      ],
    })
  );

  return { server, meta };
}
