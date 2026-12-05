import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  formatBytes,
  resolveSafeInput,
  resolveSafeOutput,
  ok,
  fail,
} from '../lib/security.js';
import { requirePro } from '../lib/license.js';

const execFileAsync = promisify(execFile);

let binaryCache = null;

async function fileExists(p) {
  try {
    const s = await fs.stat(p);
    return s.isFile();
  } catch {
    return false;
  }
}

/**
 * Locate ffmpeg and ffprobe safely on PATH or common Windows WinGet locations.
 */
export async function findMediaBinaries() {
  if (binaryCache) return binaryCache;

  let ffmpeg = null;
  let ffprobe = null;

  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    ffmpeg = 'ffmpeg';
  } catch {
    // not directly on PATH
  }
  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 3000 });
    ffprobe = 'ffprobe';
  } catch {
    // not directly on PATH
  }

  // Helpful fallback check for standard WinGet Gyan.FFmpeg folder on Windows
  if ((!ffmpeg || !ffprobe) && process.platform === 'win32') {
    const wingetBase = path.join(
      os.homedir(),
      'AppData',
      'Local',
      'Microsoft',
      'WinGet',
      'Packages'
    );
    try {
      const entries = await fs.readdir(wingetBase);
      for (const entry of entries) {
        if (!entry.toLowerCase().includes('ffmpeg')) continue;
        const pkgDir = path.join(wingetBase, entry);
        const subEntries = await fs.readdir(pkgDir);
        for (const sub of subEntries) {
          const candidateFfmpeg = path.join(pkgDir, sub, 'bin', 'ffmpeg.exe');
          const candidateFfprobe = path.join(pkgDir, sub, 'bin', 'ffprobe.exe');
          if (!ffmpeg && (await fileExists(candidateFfmpeg))) {
            ffmpeg = candidateFfmpeg;
          }
          if (!ffprobe && (await fileExists(candidateFfprobe))) {
            ffprobe = candidateFfprobe;
          }
        }
      }
    } catch {
      // ignore missing winget dir
    }
  }

  binaryCache = { ffmpeg, ffprobe };
  return binaryCache;
}

function missingFfmpegError(toolName) {
  return fail(
    `${toolName} requires local FFmpeg installed on this computer. Install FFmpeg locally (Windows: 'winget install Gyan.FFmpeg', macOS: 'brew install ffmpeg', Linux: 'sudo apt install ffmpeg') OR use browser-based WASM processing at https://solvemymedia.com.`,
    { missingDependency: 'ffmpeg' }
  );
}

export function registerMediaTools(server) {
  server.registerTool(
    'media_info',
    {
      title: 'Inspect Local Audio/Video File',
      description:
        'Inspect duration, bitrate, resolution, codecs, and streams of a local audio or video file using local FFprobe. Zero upload. Powered by SolveMyMedia.',
      inputSchema: {
        inputPath: z.string().describe('Local audio or video file path'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ inputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffprobe } = await findMediaBinaries();
        if (!ffprobe) return missingFfmpegError('media_info');

        const { stdout } = await execFileAsync(
          ffprobe,
          [
            '-v',
            'quiet',
            '-print_format',
            'json',
            '-show_format',
            '-show_streams',
            input.path,
          ],
          { timeout: 15_000 }
        );

        const parsed = JSON.parse(stdout);
        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          file: input.path,
          sizeBytes: input.size,
          sizeFormatted: formatBytes(input.size),
          formatName: parsed?.format?.format_name || null,
          durationSec: parsed?.format?.duration
            ? Number(Number(parsed.format.duration).toFixed(2))
            : null,
          bitRateBps: parsed?.format?.bit_rate ? Number(parsed.format.bit_rate) : null,
          streams: (parsed?.streams || []).map((s) => ({
            index: s.index,
            type: s.codec_type,
            codec: s.codec_name,
            width: s.width || null,
            height: s.height || null,
            sampleRate: s.sample_rate || null,
            channels: s.channels || null,
          })),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_compress_video',
    {
      title: 'Compress & Resize Local Video',
      description:
        'Compress a local MP4/MOV/MKV video using local FFmpeg (H.264/AAC, optional maxWidth scaling). Up to 1080px output is Free; >1080px / 4K mastering requires ThisMyOwn PRO.',
      inputSchema: {
        inputPath: z.string().describe('Local video file path'),
        crf: z
          .number()
          .int()
          .min(16)
          .max(36)
          .optional()
          .default(24)
          .describe('Constant Rate Factor (lower = higher quality; 22-28 recommended)'),
        maxWidth: z
          .number()
          .int()
          .min(240)
          .max(3840)
          .optional()
          .describe('Optional max width in pixels while keeping aspect ratio'),
        preset: z
          .enum(['ultrafast', 'veryfast', 'fast', 'medium', 'slow'])
          .optional()
          .default('medium'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, crf, maxWidth, preset, outputPath }) => {
      try {
        if (maxWidth && maxWidth > 1920) {
          const gate = await requirePro(`4K/Ultra-HD video export (${maxWidth}px)`);
          if (!gate.allowed) return fail(gate.upgradeMessage, { proRequired: true });
        }

        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_compress_video');

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-compressed',
          '.mp4'
        );

        const args = ['-y', '-i', input.path];
        if (maxWidth) {
          args.push('-vf', `scale='min(${maxWidth},iw)':-2`);
        }
        args.push(
          '-c:v',
          'libx264',
          '-preset',
          preset,
          '-crf',
          String(crf),
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outPath
        );

        await execFileAsync(ffmpeg, args, { timeout: 300_000 });
        const outStat = await fs.stat(outPath);
        const savedBytes = input.size - outStat.size;

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          inputPath: input.path,
          outputPath: outPath,
          beforeFormatted: formatBytes(input.size),
          afterFormatted: formatBytes(outStat.size),
          savingsPercent:
            input.size > 0
              ? Number(((savedBytes / input.size) * 100).toFixed(1))
              : 0,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_trim_extract_audio',
    {
      title: 'Trim Media or Extract Audio Locally',
      description:
        'Trim a local audio/video clip or extract clean MP3/WAV/M4A/OGG audio using local FFmpeg.',
      inputSchema: {
        inputPath: z.string().describe('Local audio or video file path'),
        action: z
          .enum(['extract_audio', 'trim_video'])
          .optional()
          .default('extract_audio'),
        audioFormat: z
          .enum(['mp3', 'm4a', 'wav', 'ogg'])
          .optional()
          .default('mp3'),
        startSec: z.number().min(0).optional().describe('Start offset in seconds'),
        durationSec: z.number().positive().optional().describe('Clip duration in seconds'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, action, audioFormat, startSec, durationSec, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_trim_extract_audio');

        const ext =
          action === 'extract_audio'
            ? `.${audioFormat}`
            : path.parse(input.path).ext || '.mp4';
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          action === 'extract_audio' ? '-audio' : '-trimmed',
          ext
        );

        const args = ['-y'];
        if (typeof startSec === 'number') args.push('-ss', String(startSec));
        args.push('-i', input.path);
        if (typeof durationSec === 'number') args.push('-t', String(durationSec));

        if (action === 'extract_audio') {
          args.push('-vn');
          if (audioFormat === 'mp3') args.push('-c:a', 'libmp3lame', '-q:a', '2');
          else if (audioFormat === 'm4a') args.push('-c:a', 'aac', '-b:a', '192k');
          else if (audioFormat === 'ogg') args.push('-c:a', 'libvorbis', '-q:a', '5');
          else args.push('-c:a', 'pcm_s16le');
        } else {
          args.push('-c', 'copy');
        }

        args.push(outPath);
        await execFileAsync(ffmpeg, args, { timeout: 180_000 });
        const outStat = await fs.stat(outPath);

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          action,
          outputPath: outPath,
          outputBytes: outStat.size,
          outputFormatted: formatBytes(outStat.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_to_gif',
    {
      title: 'Convert Video Clip to Palette-Optimized GIF',
      description:
        'Convert a local video segment into a crisp two-pass palettegen animated GIF via local FFmpeg.',
      inputSchema: {
        inputPath: z.string().describe('Local video file path'),
        startSec: z.number().min(0).optional().default(0),
        durationSec: z.number().positive().max(30).optional().default(5),
        fps: z.number().int().min(5).max(30).optional().default(12),
        width: z.number().int().min(160).max(1080).optional().default(480),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, startSec, durationSec, fps, width, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_to_gif');

        const outPath = await resolveSafeOutput(outputPath, input.path, '-clip', '.gif');
        const filter = `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;

        await execFileAsync(
          ffmpeg,
          [
            '-y',
            '-ss',
            String(startSec),
            '-t',
            String(durationSec),
            '-i',
            input.path,
            '-vf',
            filter,
            '-loop',
            '0',
            outPath,
          ],
          { timeout: 120_000 }
        );

        const outStat = await fs.stat(outPath);
        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          outputPath: outPath,
          fps,
          width,
          outputBytes: outStat.size,
          outputFormatted: formatBytes(outStat.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );
}
