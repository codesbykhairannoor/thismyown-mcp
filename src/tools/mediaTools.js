import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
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

const execFileAsync = promisify(execFile);

// Restrict FFmpeg file inputs strictly to local file/pipe protocols (anti-SSRF hardening)
const SAFE_PROTOCOLS = ['-protocol_whitelist', 'file,pipe'];

let binaryCache = null;
let gpuEncoderCache = null;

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

const GPU_CANDIDATES = {
  h264:
    process.platform === 'darwin'
      ? ['h264_videotoolbox']
      : process.platform === 'win32'
        ? ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf']
        : ['h264_nvenc', 'h264_vaapi', 'h264_qsv'],
  hevc:
    process.platform === 'darwin'
      ? ['hevc_videotoolbox']
      : process.platform === 'win32'
        ? ['hevc_nvenc', 'hevc_qsv', 'hevc_amf']
        : ['hevc_nvenc', 'hevc_vaapi', 'hevc_qsv'],
};

/**
 * Probe which hardware GPU encoders actually initialize on this device.
 */
export async function detectGpuEncoders(ffmpegBin) {
  if (gpuEncoderCache) return gpuEncoderCache;
  if (!ffmpegBin) {
    gpuEncoderCache = { h264: [], hevc: [] };
    return gpuEncoderCache;
  }

  let listed = '';
  try {
    const { stdout } = await execFileAsync(ffmpegBin, ['-hide_banner', '-encoders'], {
      timeout: 4000,
    });
    listed = stdout;
  } catch {
    gpuEncoderCache = { h264: [], hevc: [] };
    return gpuEncoderCache;
  }

  const probeOne = async (enc) => {
    if (!listed.includes(enc)) return false;
    try {
      await execFileAsync(
        ffmpegBin,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=256x256:d=0.1',
          '-frames:v',
          '1',
          '-c:v',
          enc,
          '-f',
          'null',
          '-',
        ],
        { timeout: 5000 }
      );
      return true;
    } catch {
      return false;
    }
  };

  const result = { h264: [], hevc: [] };
  for (const codec of ['h264', 'hevc']) {
    for (const enc of GPU_CANDIDATES[codec]) {
      if (await probeOne(enc)) {
        result[codec].push(enc);
      }
    }
  }

  gpuEncoderCache = result;
  return result;
}

function buildVideoCodecArgs(encoder, crf, preset) {
  if (encoder === 'libx264' || encoder === 'libx265') {
    return ['-c:v', encoder, '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p'];
  }
  if (encoder.endsWith('_nvenc')) {
    return ['-c:v', encoder, '-preset', 'p4', '-cq', String(crf), '-pix_fmt', 'yuv420p'];
  }
  if (encoder.endsWith('_qsv')) {
    return ['-c:v', encoder, '-preset', 'faster', '-global_quality', String(crf)];
  }
  if (encoder.endsWith('_amf')) {
    return ['-c:v', encoder, '-quality', 'balanced', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf)];
  }
  const qVal = Math.max(15, Math.min(95, Math.round(100 - crf * 2)));
  if (encoder.endsWith('_videotoolbox')) {
    return ['-c:v', encoder, '-q:v', String(qVal)];
  }
  if (encoder.endsWith('_mf')) {
    return ['-c:v', encoder, '-rate_control', 'quality', '-quality', String(qVal)];
  }
  return ['-c:v', encoder];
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
            ...SAFE_PROTOCOLS,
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
      title: 'Compress & Resize Local Video (Auto GPU / CPU)',
      description:
        'Compress a local MP4/MOV/MKV video using local FFmpeg with automatic hardware GPU acceleration (NVENC, Intel QSV, AMD AMF, Apple VideoToolbox, MediaFoundation) or CPU fallback (libx264/libx265). Up to 1080px is Free; >1080px / 4K requires ThisMyOwn PRO.',
      inputSchema: {
        inputPath: z.string().describe('Local video file path'),
        crf: z
          .number()
          .int()
          .min(16)
          .max(36)
          .optional()
          .default(24)
          .describe('Quality factor (lower = higher quality; 22-28 recommended)'),
        maxWidth: z
          .number()
          .int()
          .min(240)
          .max(3840)
          .optional()
          .describe('Optional max width in pixels while keeping aspect ratio'),
        codec: z
          .enum(['h264', 'hevc'])
          .optional()
          .default('h264')
          .describe('Target video codec: h264 (universal) or hevc (higher compression)'),
        acceleration: z
          .enum(['auto', 'gpu', 'cpu'])
          .optional()
          .default('auto')
          .describe('"auto" uses detected GPU encoder with safe CPU fallback; "gpu" forces GPU; "cpu" forces libx264/libx265'),
        preset: z
          .enum(['ultrafast', 'veryfast', 'fast', 'medium', 'slow'])
          .optional()
          .default('medium'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, crf, maxWidth, codec, acceleration, preset, outputPath }) => {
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

        const cpuEncoder = codec === 'hevc' ? 'libx265' : 'libx264';
        let selectedEncoder = cpuEncoder;
        let isGpu = false;

        if (acceleration !== 'cpu') {
          const gpus = await detectGpuEncoders(ffmpeg);
          const available = gpus[codec] || [];
          if (available.length > 0) {
            selectedEncoder = available[0];
            isGpu = true;
          } else if (acceleration === 'gpu') {
            return fail(
              `No working ${codec.toUpperCase()} GPU hardware encoder detected on this machine. Use acceleration="auto" or "cpu".`,
              { gpuAvailable: gpus }
            );
          }
        }

        const buildArgs = (encoder) => {
          const args = ['-y', ...SAFE_PROTOCOLS, '-i', input.path];
          const evenMaxW = maxWidth ? Math.max(240, maxWidth - (maxWidth % 2)) : null;
          const vf = evenMaxW
            ? `scale='trunc(min(${evenMaxW},iw)/2)*2':-2`
            : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
          args.push('-vf', vf);
          args.push(...buildVideoCodecArgs(encoder, crf, preset));
          args.push('-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outPath);
          return args;
        };

        const startedAt = Date.now();
        let fallbackToCpu = false;
        try {
          await execFileAsync(ffmpeg, buildArgs(selectedEncoder), { timeout: 300_000 });
        } catch (encErr) {
          if (isGpu && acceleration === 'auto') {
            fallbackToCpu = true;
            isGpu = false;
            selectedEncoder = cpuEncoder;
            await execFileAsync(ffmpeg, buildArgs(cpuEncoder), { timeout: 300_000 });
          } else {
            throw encErr;
          }
        }
        const elapsedMs = Date.now() - startedAt;

        const outStat = await fs.stat(outPath);
        const savedBytes = input.size - outStat.size;
        const savingsPercent =
          input.size > 0
            ? Number(((savedBytes / input.size) * 100).toFixed(1))
            : 0;

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          inputPath: input.path,
          outputPath: outPath,
          codec,
          encoderUsed: selectedEncoder,
          hardwareAccelerated: isGpu,
          fallbackToCpu,
          elapsedMs,
          beforeBytes: input.size,
          beforeFormatted: formatBytes(input.size),
          afterBytes: outStat.size,
          afterFormatted: formatBytes(outStat.size),
          savingsPercent,
          ...(savedBytes <= 0
            ? {
              note: 'Output was not smaller because the source file is already tightly compressed. Try higher crf (28-32), codec="hevc", or smaller maxWidth.',
            }
            : {}),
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

        const args = ['-y', ...SAFE_PROTOCOLS];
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
            ...SAFE_PROTOCOLS,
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

  server.registerTool(
    'media_silence_detect',
    {
      title: 'Detect Silence Timestamps in Audio/Video',
      description:
        'Analyze a local audio or video file with FFmpeg silencedetect filter and return exact silence intervals (startSec, endSec, durationSec) for podcast/video editing.',
      inputSchema: {
        inputPath: z.string().describe('Local audio or video file path'),
        noiseDb: z
          .number()
          .min(-70)
          .max(-5)
          .optional()
          .default(-30)
          .describe('Noise floor threshold in dB (default: -30)'),
        minSilenceSec: z
          .number()
          .min(0.1)
          .max(30)
          .optional()
          .default(0.5)
          .describe('Minimum silence duration in seconds (default: 0.5)'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ inputPath, noiseDb, minSilenceSec }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_silence_detect');

        const { stderr } = await execFileAsync(
          ffmpeg,
          [
            '-protocol_whitelist',
            'file,pipe',
            '-i',
            input.path,
            '-af',
            `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
            '-f',
            'null',
            '-',
          ],
          { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 }
        );

        const intervals = [];
        let openStart = null;
        for (const line of stderr.split(/\r?\n/)) {
          const startMatch = /silence_start:\s*([0-9.]+)/.exec(line);
          if (startMatch) {
            openStart = Number(startMatch[1]);
            continue;
          }
          const endMatch =
            /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/.exec(line);
          if (endMatch) {
            intervals.push({
              startSec: openStart !== null ? Number(openStart.toFixed(3)) : null,
              endSec: Number(Number(endMatch[1]).toFixed(3)),
              durationSec: Number(Number(endMatch[2]).toFixed(3)),
            });
            openStart = null;
          }
        }
        if (openStart !== null) {
          intervals.push({
            startSec: Number(openStart.toFixed(3)),
            endSec: null,
            durationSec: null,
          });
        }

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          file: input.path,
          noiseDb,
          minSilenceSec,
          silenceCount: intervals.length,
          intervals,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_extract_frames',
    {
      title: 'Extract Thumbnail / Storyboard Frames from Video',
      description:
        'Extract either 1 frame at a specific timestamp (atSec) OR multiple evenly-spaced storyboard frames from a local video into PNG/JPEG. Free <=3 frames; ThisMyOwn PRO unlocks unlimited frame extraction.',
      inputSchema: {
        inputPath: z.string().describe('Local video file path'),
        atSec: z
          .number()
          .min(0)
          .optional()
          .describe('Single timestamp in seconds; omit to sample multiple frames across intervalSec'),
        intervalSec: z
          .number()
          .positive()
          .optional()
          .default(2)
          .describe('Seconds between sampled frames when atSec is omitted'),
        maxFrames: z.number().int().min(1).max(60).optional().default(3),
        format: z.enum(['jpg', 'png']).optional().default('jpg'),
        width: z.number().int().min(120).max(1920).optional(),
        outputDir: z.string().optional(),
      },
    },
    async ({ inputPath, atSec, intervalSec, maxFrames, format, width, outputDir }) => {
      try {
        const expectedCount = typeof atSec === 'number' ? 1 : maxFrames;
        if (expectedCount > 3) {
          const gate = await requirePro(
            `Extracting ${expectedCount} storyboard frames (Free limit: 3 frames)`
          );
          if (!gate.allowed) return fail(gate.upgradeMessage, { proRequired: true });
        }

        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_extract_frames');

        const dir = await resolveSafeOutputDir(
          outputDir,
          input.path,
          `${path.parse(input.path).name}-frames`
        );
        const baseName = path.parse(input.path).name;
        const scalePart = width ? `,scale=${width}:-1` : '';

        if (typeof atSec === 'number') {
          const singleOut = path.join(dir, `${baseName}-frame.${format}`);
          const vfArgs = width ? ['-vf', `scale=${width}:-1`] : [];
          await execFileAsync(
            ffmpeg,
            [
              '-y',
              ...SAFE_PROTOCOLS,
              '-ss',
              String(atSec),
              '-i',
              input.path,
              ...vfArgs,
              '-frames:v',
              '1',
              singleOut,
            ],
            { timeout: 60_000 }
          );
          const st = await fs.stat(singleOut);
          return ok({
            ok: true,
            suiteApp: 'SolveMyMedia (solvemymedia.com)',
            outputDir: dir,
            frames: [{ path: singleOut, sizeFormatted: formatBytes(st.size) }],
          });
        }

        const pattern = path.join(dir, `${baseName}-%03d.${format}`);
        await execFileAsync(
          ffmpeg,
          [
            '-y',
            ...SAFE_PROTOCOLS,
            '-i',
            input.path,
            '-vf',
            `fps=1/${intervalSec}${scalePart}`,
            '-frames:v',
            String(maxFrames),
            pattern,
          ],
          { timeout: 120_000 }
        );

        const entries = (await fs.readdir(dir))
          .filter((f) => f.startsWith(`${baseName}-`) && f.endsWith(`.${format}`))
          .sort();
        const frames = [];
        for (const f of entries) {
          const full = path.join(dir, f);
          const st = await fs.stat(full);
          frames.push({ path: full, sizeFormatted: formatBytes(st.size) });
        }

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          outputDir: dir,
          frameCount: frames.length,
          frames,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_audio_normalize',
    {
      title: 'Normalize Audio/Video Loudness (EBU R128)',
      description:
        'Normalize audio volume of a local MP3/WAV/M4A/MP4 file to broadcast EBU R128 loudness (-16 LUFS default) using local FFmpeg loudnorm filter.',
      inputSchema: {
        inputPath: z.string().describe('Local audio or video file path'),
        targetLufs: z
          .number()
          .min(-24)
          .max(-9)
          .optional()
          .default(-16)
          .describe('Target integrated loudness in LUFS (-16 for YouTube/podcast, -14 for Spotify)'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, targetLufs, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_audio_normalize');

        const ext = path.parse(input.path).ext || '.mp4';
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-normalized',
          ext
        );

        try {
          await execFileAsync(
            ffmpeg,
            [
              '-y',
              ...SAFE_PROTOCOLS,
              '-i',
              input.path,
              '-c:v',
              'copy',
              '-af',
              `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11,aresample=48000`,
              outPath,
            ],
            { timeout: 180_000 }
          );
        } catch (ffErr) {
          // Pure digital silence can produce NaN/+-Inf inside loudnorm; fall back to dynaudnorm
          const msg = `${ffErr?.stderr || ffErr?.message || ''}`;
          if (/NaN|Invalid argument/i.test(msg)) {
            await execFileAsync(
              ffmpeg,
              [
                '-y',
                ...SAFE_PROTOCOLS,
                '-i',
                input.path,
                '-c:v',
                'copy',
                '-af',
                'dynaudnorm,aresample=48000',
                outPath,
              ],
              { timeout: 180_000 }
            );
          } else {
            throw ffErr;
          }
        }

        const st = await fs.stat(outPath);
        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          targetLufs,
          outputPath: outPath,
          outputBytes: st.size,
          outputFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_concat',
    {
      title: 'Concatenate Multiple Audio or Video Clips',
      description:
        'Join 2 or more local audio or video clips in order via local FFmpeg concat demuxer. Free tier supports up to 2 clips; ThisMyOwn PRO unlocks unlimited clip concatenation.',
      inputSchema: {
        inputPaths: z
          .array(z.string())
          .min(2)
          .describe('Ordered local media file paths (matching codec/resolution recommended)'),
        reencode: z
          .boolean()
          .optional()
          .default(false)
          .describe('Re-encode streams if clips differ slightly; false uses fast lossless stream copy'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPaths, reencode, outputPath }) => {
      let listPath = null;
      try {
        if (inputPaths.length > 2) {
          const gate = await requirePro(
            `Concatenating ${inputPaths.length} media clips (Free limit: 2 clips)`
          );
          if (!gate.allowed) return fail(gate.upgradeMessage, { proRequired: true });
        }

        const inputs = await resolveSafeInputs(inputPaths);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_concat');

        const ext = path.parse(inputs[0].path).ext || '.mp4';
        const outPath = await resolveSafeOutput(
          outputPath,
          inputs[0].path,
          '-concat',
          ext
        );

        listPath = path.join(
          path.dirname(outPath),
          `.thismyown-concat-${Date.now()}.txt`
        );
        const listBody = inputs
          .map((item) => `file '${item.path.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
          .join('\n');
        await fs.writeFile(listPath, listBody, 'utf8');

        const codecArgs = reencode
          ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac']
          : ['-c', 'copy'];

        await execFileAsync(
          ffmpeg,
          ['-y', ...SAFE_PROTOCOLS, '-f', 'concat', '-safe', '0', '-i', listPath, ...codecArgs, outPath],
          { timeout: 300_000 }
        );

        const st = await fs.stat(outPath);
        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          clipCount: inputs.length,
          mode: reencode ? 'reencode' : 'stream-copy',
          outputPath: outPath,
          outputBytes: st.size,
          outputFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      } finally {
        if (listPath) {
          await fs.unlink(listPath).catch(() => { });
        }
      }
    }
  );

  server.registerTool(
    'media_mute_video',
    {
      title: 'Remove Audio Track from Video (Mute)',
      description:
        'Strip all audio streams from a local MP4/MOV/MKV video losslessly (-an -c:v copy) without re-encoding video.',
      inputSchema: {
        inputPath: z.string().describe('Local video file path'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_mute_video');

        const ext = path.parse(input.path).ext || '.mp4';
        const outPath = await resolveSafeOutput(outputPath, input.path, '-muted', ext);

        await execFileAsync(
          ffmpeg,
          ['-y', ...SAFE_PROTOCOLS, '-i', input.path, '-an', '-c:v', 'copy', outPath],
          { timeout: 120_000 }
        );

        const st = await fs.stat(outPath);
        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          outputPath: outPath,
          beforeFormatted: formatBytes(input.size),
          afterFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_video_speed',
    {
      title: 'Change Video/Audio Playback Speed',
      description:
        'Speed up or slow down a local video or audio clip cleanly (0.25x to 4.0x) using local FFmpeg.',
      inputSchema: {
        inputPath: z.string().describe('Local video or audio file path'),
        speed: z
          .number()
          .min(0.25)
          .max(4)
          .describe('Playback speed multiplier (e.g. 0.5 for half speed, 1.5 or 2.0 for faster)'),
        keepAudio: z.boolean().optional().default(true),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, speed, keepAudio, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg, ffprobe } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_video_speed');

        let hasVideo = true;
        let hasAudio = true;
        if (ffprobe) {
          try {
            const { stdout } = await execFileAsync(
              ffprobe,
              ['-v', 'quiet', ...SAFE_PROTOCOLS, '-print_format', 'json', '-show_streams', input.path],
              { timeout: 10_000 }
            );
            const streams = JSON.parse(stdout)?.streams || [];
            hasVideo = streams.some((s) => s.codec_type === 'video');
            hasAudio = streams.some((s) => s.codec_type === 'audio');
          } catch {
            // proceed with defaults
          }
        }

        const ext = path.parse(input.path).ext || '.mp4';
        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          `-${speed}x`,
          ext
        );

        // Chain atempo filters in [0.5, 2.0] range
        const buildAtempo = (factor) => {
          const stages = [];
          let rem = factor;
          while (rem > 2.0) {
            stages.push('atempo=2.0');
            rem /= 2.0;
          }
          while (rem < 0.5) {
            stages.push('atempo=0.5');
            rem /= 0.5;
          }
          stages.push(`atempo=${rem.toFixed(4)}`);
          return stages.join(',');
        };

        const args = ['-y', ...SAFE_PROTOCOLS, '-i', input.path];
        if (hasVideo) {
          args.push('-vf', `setpts=${(1 / speed).toFixed(5)}*PTS`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
        }
        if (hasAudio && keepAudio) {
          args.push('-af', buildAtempo(speed));
        } else if (hasVideo) {
          args.push('-an');
        }
        args.push(outPath);

        await execFileAsync(ffmpeg, args, { timeout: 300_000 });
        const st = await fs.stat(outPath);

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          speed,
          outputPath: outPath,
          outputFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_crop_video',
    {
      title: 'Crop Video Aspect Ratio or Region',
      description:
        'Center-crop a video into vertical 9:16 (Reels/TikTok/Shorts), square 1:1, 4:5, 16:9, OR crop an exact pixel rectangle (x, y, width, height).',
      inputSchema: {
        inputPath: z.string().describe('Local video file path'),
        aspectPreset: z
          .enum(['9:16', '1:1', '4:5', '16:9'])
          .optional()
          .describe('Auto center-crop aspect ratio preset'),
        cropRect: z
          .object({
            width: z.number().int().positive(),
            height: z.number().int().positive(),
            x: z.number().int().min(0).default(0),
            y: z.number().int().min(0).default(0),
          })
          .optional()
          .describe('Exact pixel crop rectangle (used if aspectPreset is omitted)'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, aspectPreset, cropRect, outputPath }) => {
      try {
        if (!aspectPreset && !cropRect) {
          return fail('Provide either aspectPreset ("9:16"|"1:1"|"4:5"|"16:9") or cropRect.');
        }
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_crop_video');

        let filterExpr;
        if (aspectPreset) {
          const ratios = { '9:16': '9/16', '1:1': '1', '4:5': '4/5', '16:9': '16/9' };
          const r = ratios[aspectPreset];
          filterExpr = `crop='trunc(min(iw,ih*(${r}))/2)*2':'trunc(min(ih,iw/(${r}))/2)*2'`;
        } else {
          const safeW = Math.max(2, cropRect.width - (cropRect.width % 2));
          const safeH = Math.max(2, cropRect.height - (cropRect.height % 2));
          filterExpr = `crop=${safeW}:${safeH}:${cropRect.x}:${cropRect.y}`;
        }

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          aspectPreset ? `-${aspectPreset.replace(':', 'x')}` : '-cropped',
          '.mp4'
        );

        await execFileAsync(
          ffmpeg,
          [
            '-y',
            ...SAFE_PROTOCOLS,
            '-i',
            input.path,
            '-vf',
            filterExpr,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'copy',
            '-movflags',
            '+faststart',
            outPath,
          ],
          { timeout: 300_000 }
        );

        const st = await fs.stat(outPath);
        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          aspectPreset: aspectPreset || 'custom',
          outputPath: outPath,
          outputFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_watermark_video',
    {
      title: 'Overlay Logo Watermark onto Video',
      description:
        'Stamp a local PNG/WebP logo watermark onto a local video at any corner or center using FFmpeg filter_complex.',
      inputSchema: {
        inputPath: z.string().describe('Local video file path'),
        watermarkImagePath: z.string().describe('Local PNG/WebP logo image path'),
        position: z
          .enum(['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center'])
          .optional()
          .default('bottom-right'),
        logoWidthPx: z.number().int().min(24).max(800).optional().default(140),
        marginPx: z.number().int().min(0).max(200).optional().default(20),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, watermarkImagePath, position, logoWidthPx, marginPx, outputPath }) => {
      try {
        const video = await resolveSafeInput(inputPath);
        const logo = await resolveSafeInput(watermarkImagePath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_watermark_video');

        const coords = {
          'top-left': `${marginPx}:${marginPx}`,
          'top-right': `W-w-${marginPx}:${marginPx}`,
          'bottom-left': `${marginPx}:H-h-${marginPx}`,
          'bottom-right': `W-w-${marginPx}:H-h-${marginPx}`,
          center: '(W-w)/2:(H-h)/2',
        };

        const outPath = await resolveSafeOutput(outputPath, video.path, '-watermarked', '.mp4');
        const filter = `[1:v]scale=${logoWidthPx}:-1[wm];[0:v][wm]overlay=${coords[position]}`;

        await execFileAsync(
          ffmpeg,
          [
            '-y',
            ...SAFE_PROTOCOLS,
            '-i',
            video.path,
            ...SAFE_PROTOCOLS,
            '-i',
            logo.path,
            '-filter_complex',
            filter,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'copy',
            '-movflags',
            '+faststart',
            outPath,
          ],
          { timeout: 300_000 }
        );

        const st = await fs.stat(outPath);
        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          position,
          outputPath: outPath,
          outputFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_strip_edit_metadata',
    {
      title: 'Strip or Edit Video/Audio Metadata Tags',
      description:
        'Remove hidden device/software/creation metadata (-map_metadata -1) and/or write clean title, artist, album, comment tags losslessly.',
      inputSchema: {
        inputPath: z.string().describe('Local audio or video file path'),
        stripExisting: z.boolean().optional().default(true),
        title: z.string().optional(),
        artist: z.string().optional(),
        album: z.string().optional(),
        comment: z.string().optional(),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, stripExisting, title, artist, album, comment, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_strip_edit_metadata');

        const ext = path.parse(input.path).ext || '.mp4';
        const outPath = await resolveSafeOutput(outputPath, input.path, '-cleanmeta', ext);

        const args = ['-y', ...SAFE_PROTOCOLS, '-i', input.path];
        if (stripExisting) args.push('-map_metadata', '-1');
        if (title !== undefined) args.push('-metadata', `title=${title}`);
        if (artist !== undefined) args.push('-metadata', `artist=${artist}`);
        if (album !== undefined) args.push('-metadata', `album=${album}`);
        if (comment !== undefined) args.push('-metadata', `comment=${comment}`);
        args.push('-c', 'copy', outPath);

        await execFileAsync(ffmpeg, args, { timeout: 120_000 });
        const st = await fs.stat(outPath);

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          strippedExisting: stripExisting,
          outputPath: outPath,
          outputFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'media_convert_format',
    {
      title: 'Convert Video or Audio Format Locally',
      description:
        'Convert local media files cleanly between MP4, WebM, MKV, MOV, MP3, WAV, M4A, OGG, and FLAC using local FFmpeg.',
      inputSchema: {
        inputPath: z.string().describe('Local media file path'),
        targetFormat: z
          .enum(['mp4', 'webm', 'mkv', 'mov', 'mp3', 'wav', 'm4a', 'ogg', 'flac'])
          .describe('Target container/audio format'),
        outputPath: z.string().optional(),
      },
    },
    async ({ inputPath, targetFormat, outputPath }) => {
      try {
        const input = await resolveSafeInput(inputPath);
        const { ffmpeg } = await findMediaBinaries();
        if (!ffmpeg) return missingFfmpegError('media_convert_format');

        const outPath = await resolveSafeOutput(
          outputPath,
          input.path,
          '-converted',
          `.${targetFormat}`
        );

        const args = ['-y', ...SAFE_PROTOCOLS, '-i', input.path];
        const audioOnly = ['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(targetFormat);
        if (audioOnly) args.push('-vn');

        if (targetFormat === 'mp3') args.push('-c:a', 'libmp3lame', '-q:a', '2');
        else if (targetFormat === 'm4a') args.push('-c:a', 'aac', '-b:a', '192k');
        else if (targetFormat === 'ogg') args.push('-c:a', 'libvorbis', '-q:a', '5');
        else if (targetFormat === 'flac') args.push('-c:a', 'flac');
        else if (targetFormat === 'wav') args.push('-c:a', 'pcm_s16le');
        else if (targetFormat === 'webm') args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-c:a', 'libopus');
        else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart');

        args.push(outPath);
        await execFileAsync(ffmpeg, args, { timeout: 300_000 });
        const st = await fs.stat(outPath);

        return ok({
          ok: true,
          suiteApp: 'SolveMyMedia (solvemymedia.com)',
          targetFormat,
          outputPath: outPath,
          beforeFormatted: formatBytes(input.size),
          afterFormatted: formatBytes(st.size),
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );
}
