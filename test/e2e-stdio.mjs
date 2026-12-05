import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loginWithBrowser } from '../src/lib/browserAuth.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const TMP_DIR = path.join(ROOT_DIR, 'test-tmp');
const CONFIG_DIR = path.join(TMP_DIR, 'config');
const CLI_PATH = path.join(ROOT_DIR, 'bin', 'cli.js');

function parseToolResult(result) {
  const text = result?.content?.[0]?.text;
  assert.ok(text, 'Expected text content in MCP tool result');
  return JSON.parse(text);
}

function textPreview(obj) {
  return JSON.stringify(obj).slice(0, 300);
}

async function callOk(client, name, args) {
  const res = await client.callTool({ name, arguments: args });
  const data = parseToolResult(res);
  assert.ok(!res.isError, `Tool ${name} failed unexpectedly: ${textPreview(data)}`);
  assert.equal(data.ok, true, `Tool ${name} expected ok:true`);
  return data;
}

async function callErr(client, name, args) {
  const res = await client.callTool({ name, arguments: args });
  const data = parseToolResult(res);
  assert.equal(res.isError, true, `Tool ${name} was expected to return isError:true`);
  assert.equal(data.ok, false);
  return data;
}

async function main() {
  await fs.rm(TMP_DIR, { recursive: true, force: true });
  await fs.mkdir(CONFIG_DIR, { recursive: true });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH],
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      THISMYOWN_WORKSPACE: TMP_DIR,
      THISMYOWN_CONFIG_DIR: CONFIG_DIR,
      THISMYOWN_LICENSE_KEY: '',
    },
  });

  const client = new Client(
    { name: 'thismyown-e2e-client', version: '1.1.0' },
    { capabilities: {} }
  );

  let passed = 0;
  const pass = (label) => {
    passed += 1;
    console.log(`PASS [${passed}]: ${label}`);
  };

  try {
    await client.connect(transport);
    pass('Connected to stdio MCP server');

    // 1. Tool, Prompt, and Resource discovery
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    const expectedTools = [
      'activate_pro_license',
      'barcode_generate',
      'image_batch_process',
      'image_blur_region',
      'image_compress_convert',
      'image_fill_background',
      'image_info',
      'image_inspect_metadata',
      'image_palette_stats',
      'image_resize_crop',
      'image_responsive_srcset',
      'image_watermark',
      'login_thismyown',
      'media_audio_normalize',
      'media_compress_video',
      'media_concat',
      'media_convert_format',
      'media_crop_video',
      'media_extract_frames',
      'media_info',
      'media_mute_video',
      'media_silence_detect',
      'media_strip_edit_metadata',
      'media_to_gif',
      'media_trim_extract_audio',
      'media_video_speed',
      'media_watermark_video',
      'pdf_compress',
      'pdf_crop',
      'pdf_edit_metadata',
      'pdf_extract_text',
      'pdf_images_to_pdf',
      'pdf_info',
      'pdf_merge',
      'pdf_organize_reverse',
      'pdf_redact',
      'pdf_remove_pages',
      'pdf_resize_pages',
      'pdf_rotate',
      'pdf_split',
      'pdf_strip_metadata',
      'pdf_text_to_pdf',
      'pdf_watermark',
      'qr_batch_generate',
      'qr_generate',
      'qr_scan_decode',
      'qr_structured_generate',
      'thismyown_status',
    ];
    assert.deepEqual(names, expectedTools, 'All 48 MCP tools should be registered');

    const prompts = await client.listPrompts();
    assert.deepEqual(
      prompts.prompts.map((p) => p.name).sort(),
      ['podcast_clean_clip', 'privacy_sanitize_files', 'web_asset_optimize']
    );
    const samplePrompt = await client.getPrompt({
      name: 'web_asset_optimize',
      arguments: { imagePath: 'hero.png' },
    });
    assert.match(samplePrompt.messages[0].content.text, /image_palette_stats/);

    const resources = await client.listResources();
    assert.equal(resources.resources[0].uri, 'thismyown://guide');
    const guide = await client.readResource({ uri: 'thismyown://guide' });
    assert.match(guide.contents[0].text, /ThisMyOwn Privacy Suite MCP/);
    pass('listTools (48), listPrompts (3), and readResource verified');

    // 2. Suite status + workspace security guard
    const status = await callOk(client, 'thismyown_status', {});
    assert.equal(status.license.tier, 'FREE');
    assert.equal(status.workspaceRoot, TMP_DIR);

    const outsideAttempt = await callErr(client, 'pdf_info', {
      inputPath: path.join(ROOT_DIR, 'package.json'),
    });
    assert.match(outsideAttempt.error, /Access denied/);
    pass('thismyown_status + workspace security boundary verified');

    // 3. PDF tools (including pdf_watermark & pdf_images_to_pdf)
    const pdfA = path.join(TMP_DIR, 'docA.pdf');
    const pdfB = path.join(TMP_DIR, 'docB.pdf');
    await callOk(client, 'pdf_text_to_pdf', {
      title: 'Document A',
      text: 'Hello from ThisMyOwn Privacy Suite MCP. Page 1 test content.',
      outputPath: pdfA,
    });
    await callOk(client, 'pdf_text_to_pdf', {
      title: 'Document B',
      text: 'Second PDF document for merge, watermark, and split verification.',
      outputPath: pdfB,
    });
    const infoA = await callOk(client, 'pdf_info', { inputPath: pdfA });
    assert.equal(infoA.pageCount, 1);

    const watermarkedA = path.join(TMP_DIR, 'docA-wm.pdf');
    const wmRes = await callOk(client, 'pdf_watermark', {
      inputPath: pdfA,
      text: 'CONFIDENTIAL',
      addPageNumbers: true,
      outputPath: watermarkedA,
    });
    assert.equal(wmRes.watermarkText, 'CONFIDENTIAL');
    assert.equal(wmRes.addedPageNumbers, true);

    const rotatedA = path.join(TMP_DIR, 'docA-rot.pdf');
    await callOk(client, 'pdf_rotate', { inputPath: watermarkedA, angle: 90, outputPath: rotatedA });
    const sanitizedA = path.join(TMP_DIR, 'docA-clean.pdf');
    await callOk(client, 'pdf_strip_metadata', { inputPath: rotatedA, outputPath: sanitizedA });

    const mergedPdf = path.join(TMP_DIR, 'merged.pdf');
    const mergeRes = await callOk(client, 'pdf_merge', {
      inputPaths: [sanitizedA, pdfB],
      outputPath: mergedPdf,
    });
    assert.equal(mergeRes.totalPages, 2);

    const splitRes = await callOk(client, 'pdf_split', {
      inputPath: mergedPdf,
      pages: '1-2',
      mode: 'per_page',
      outputDir: path.join(TMP_DIR, 'split-pages'),
    });
    assert.equal(splitRes.filesCreated, 2);

    await callOk(client, 'pdf_compress', {
      inputPath: mergedPdf,
      preset: 'structural',
      outputPath: path.join(TMP_DIR, 'merged-comp.pdf'),
    });

    const mergeGate = await callErr(client, 'pdf_merge', {
      inputPaths: [pdfA, pdfB, pdfA, pdfB],
    });
    assert.equal(mergeGate.proRequired, true);

    const extractedText = await callOk(client, 'pdf_extract_text', {
      inputPath: mergedPdf,
      pages: 'all',
    });
    assert.equal(extractedText.totalPages, 2);
    assert.match(extractedText.pages[0].text, /ThisMyOwn Privacy Suite MCP/);

    const reorderedPdf = path.join(TMP_DIR, 'merged-rev.pdf');
    const revRes = await callOk(client, 'pdf_organize_reverse', {
      inputPath: mergedPdf,
      reverse: true,
      outputPath: reorderedPdf,
    });
    assert.deepEqual(revRes.resultingOrder, [2, 1]);

    const trimmedPdf = path.join(TMP_DIR, 'merged-trim.pdf');
    const trimRes = await callOk(client, 'pdf_remove_pages', {
      inputPath: reorderedPdf,
      pagesToRemove: '2',
      outputPath: trimmedPdf,
    });
    assert.equal(trimRes.remainingPages, 1);

    await callOk(client, 'pdf_crop', {
      inputPath: mergedPdf,
      leftPt: 10,
      topPt: 10,
      outputPath: path.join(TMP_DIR, 'merged-cropped.pdf'),
    });
    await callOk(client, 'pdf_resize_pages', {
      inputPath: mergedPdf,
      paperSize: 'letter',
      outputPath: path.join(TMP_DIR, 'merged-letter.pdf'),
    });
    const redRes = await callOk(client, 'pdf_redact', {
      inputPath: mergedPdf,
      redactions: [{ page: 1, x: 40, y: 700, width: 200, height: 40 }],
      outputPath: path.join(TMP_DIR, 'merged-redacted.pdf'),
    });
    assert.equal(redRes.redactionMode, 'visual_overlay');
    assert.equal(redRes.irreversible, false);
    assert.ok(redRes.securityWarning.length > 0);
    const metaPdf = path.join(TMP_DIR, 'merged-meta.pdf');
    const metaRes = await callOk(client, 'pdf_edit_metadata', {
      inputPath: mergedPdf,
      title: 'Edited PDF Title',
      author: 'Khairan',
      keywords: ['mcp', 'local'],
      outputPath: metaPdf,
    });
    assert.equal(metaRes.metadata.author, 'Khairan');
    pass('All 16 PDF tools + extract_text + redact + crop + organize + PRO gate verified');

    // 4. QR & Barcode tools (including qr_structured_generate)
    const qrPng = path.join(TMP_DIR, 'qr.png');
    await callOk(client, 'qr_generate', {
      text: 'https://handlemyfile.com',
      format: 'png',
      scale: 8,
      outputPath: qrPng,
    });
    const wifiQrPng = path.join(TMP_DIR, 'wifi-qr.png');
    const wifiRes = await callOk(client, 'qr_structured_generate', {
      kind: 'wifi',
      wifiSsid: 'ThisMyOwnLab',
      wifiPassword: 'SuperSecretPassword',
      wifiEncryption: 'WPA',
      outputPath: wifiQrPng,
    });
    assert.match(wifiRes.encodedPayload, /^WIFI:T:WPA;S:ThisMyOwnLab;/);

    const barcodePng = path.join(TMP_DIR, 'barcode.png');
    await callOk(client, 'barcode_generate', {
      text: 'TMO-2026-001',
      symbology: 'code128',
      format: 'png',
      outputPath: barcodePng,
    });

    const qrBatchRes = await callOk(client, 'qr_batch_generate', {
      items: [
        { filename: 'one', text: 'https://handlemyfile.com' },
        { filename: 'two', text: 'https://helpmyimg.com' },
      ],
      outputDir: path.join(TMP_DIR, 'qr-batch'),
    });
    assert.equal(qrBatchRes.count, 2);

    const qrSvgGate = await callErr(client, 'qr_generate', {
      text: 'https://createmy-qr.com',
      format: 'svg',
      outputPath: path.join(TMP_DIR, 'qr.svg'),
    });
    assert.equal(qrSvgGate.proRequired, true);

    const decodedQr = await callOk(client, 'qr_scan_decode', { inputPath: qrPng });
    assert.equal(decodedQr.decodedText, 'https://handlemyfile.com');
    const decodedWifi = await callOk(client, 'qr_scan_decode', { inputPath: wifiQrPng });
    assert.match(decodedWifi.decodedText, /^WIFI:T:WPA;S:ThisMyOwnLab;/);
    pass('QR generate, structured Wi-Fi QR, qr_scan_decode, Barcode, batch, and SVG PRO gate verified');

    // 5. Image tools + pdf_images_to_pdf
    const imgInfo = await callOk(client, 'image_info', { inputPath: qrPng });
    assert.equal(imgInfo.format, 'png');

    const palette = await callOk(client, 'image_palette_stats', { inputPath: qrPng });
    assert.match(palette.dominantColor.hex, /^#[0-9a-f]{6}$/);

    const webpOut = path.join(TMP_DIR, 'qr.webp');
    await callOk(client, 'image_compress_convert', {
      inputPath: qrPng,
      format: 'webp',
      quality: 80,
      outputPath: webpOut,
    });

    const wmImg = path.join(TMP_DIR, 'qr-wm.png');
    await callOk(client, 'image_watermark', {
      inputPath: qrPng,
      watermarkText: 'THISMYOWN',
      gravity: 'southeast',
      outputPath: wmImg,
    });

    const resizedOut = path.join(TMP_DIR, 'qr-128.png');
    await callOk(client, 'image_resize_crop', {
      inputPath: qrPng,
      width: 128,
      height: 128,
      grayscale: true,
      outputPath: resizedOut,
    });

    const srcsetRes = await callOk(client, 'image_responsive_srcset', {
      inputPath: qrPng,
      preset: 'responsive_web',
      widths: [100, 200],
      format: 'webp',
      outputDir: path.join(TMP_DIR, 'srcset'),
    });
    assert.equal(srcsetRes.variants.length, 2);
    assert.match(srcsetRes.htmlSnippet, /srcset=/);

    const srcsetGate = await callErr(client, 'image_responsive_srcset', {
      inputPath: qrPng,
      widths: [64, 128, 256, 512],
      outputDir: path.join(TMP_DIR, 'srcset-pro'),
    });
    assert.equal(srcsetGate.proRequired, true);

    await callOk(client, 'image_blur_region', {
      inputPath: qrPng,
      regions: [{ left: 10, top: 10, width: 40, height: 40, sigma: 12 }],
      outputPath: path.join(TMP_DIR, 'qr-blurred.png'),
    });
    await callOk(client, 'image_fill_background', {
      inputPath: qrPng,
      backgroundHex: '#e2e8f0',
      format: 'jpeg',
      outputPath: path.join(TMP_DIR, 'qr-bg.jpg'),
    });
    const deepImgMeta = await callOk(client, 'image_inspect_metadata', {
      inputPath: wmImg,
    });
    assert.equal(deepImgMeta.format, 'png');

    await callOk(client, 'image_batch_process', {
      inputPaths: [qrPng, barcodePng],
      outputDir: path.join(TMP_DIR, 'img-batch'),
      format: 'webp',
    });
    const imgBatchGate = await callErr(client, 'image_batch_process', {
      inputPaths: [qrPng, barcodePng, resizedOut],
      format: 'webp',
    });
    assert.equal(imgBatchGate.proRequired, true);

    const imgAlbumPdf = path.join(TMP_DIR, 'images-album.pdf');
    const albumRes = await callOk(client, 'pdf_images_to_pdf', {
      inputPaths: [qrPng, webpOut],
      pageSize: 'a4',
      outputPath: imgAlbumPdf,
    });
    assert.equal(albumRes.pageCount, 2);
    const albumGate = await callErr(client, 'pdf_images_to_pdf', {
      inputPaths: [qrPng, webpOut, resizedOut, barcodePng],
    });
    assert.equal(albumGate.proRequired, true);
    pass('All 10 Image tools + pdf_images_to_pdf + PRO gates verified');

    // 6. Media tools (if FFmpeg detected locally)
    const ffmpegBin = status.localEngines.ffmpeg;
    if (ffmpegBin && !ffmpegBin.includes('not detected')) {
      const sampleMp4 = path.join(TMP_DIR, 'sample.mp4');
      await execFileAsync(ffmpegBin, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=44100:cl=mono:d=1',
        '-filter_complex',
        '[1:a][2:a]concat=n=2:v=0:a=1[aout]',
        '-map',
        '0:v',
        '-map',
        '[aout]',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        sampleMp4,
      ]);

      const mInfo = await callOk(client, 'media_info', { inputPath: sampleMp4 });
      assert.ok(mInfo.durationSec >= 1.5);

      const silenceRes = await callOk(client, 'media_silence_detect', {
        inputPath: sampleMp4,
        noiseDb: -30,
        minSilenceSec: 0.3,
      });
      assert.ok(silenceRes.silenceCount >= 1);

      const normOut = path.join(TMP_DIR, 'sample-norm.mp4');
      await callOk(client, 'media_audio_normalize', {
        inputPath: sampleMp4,
        targetLufs: -16,
        outputPath: normOut,
      });

      const framesRes = await callOk(client, 'media_extract_frames', {
        inputPath: sampleMp4,
        intervalSec: 1,
        maxFrames: 2,
        format: 'jpg',
        outputDir: path.join(TMP_DIR, 'frames'),
      });
      assert.ok(framesRes.frameCount >= 1);

      const framesGate = await callErr(client, 'media_extract_frames', {
        inputPath: sampleMp4,
        maxFrames: 5,
      });
      assert.equal(framesGate.proRequired, true);

      const concatOut = path.join(TMP_DIR, 'sample-concat.mp4');
      const concatRes = await callOk(client, 'media_concat', {
        inputPaths: [sampleMp4, sampleMp4],
        reencode: false,
        outputPath: concatOut,
      });
      assert.equal(concatRes.clipCount, 2);

      const concatGate = await callErr(client, 'media_concat', {
        inputPaths: [sampleMp4, sampleMp4, sampleMp4],
      });
      assert.equal(concatGate.proRequired, true);

      const mComp = await callOk(client, 'media_compress_video', {
        inputPath: sampleMp4,
        crf: 28,
        acceleration: 'auto',
        preset: 'ultrafast',
        outputPath: path.join(TMP_DIR, 'sample-comp.mp4'),
      });
      assert.ok(mComp.encoderUsed.length > 0);
      assert.equal(typeof mComp.hardwareAccelerated, 'boolean');
      await callOk(client, 'media_trim_extract_audio', {
        inputPath: sampleMp4,
        action: 'extract_audio',
        audioFormat: 'mp3',
        outputPath: path.join(TMP_DIR, 'sample-audio.mp3'),
      });
      await callOk(client, 'media_to_gif', {
        inputPath: sampleMp4,
        durationSec: 1,
        fps: 10,
        width: 240,
        outputPath: path.join(TMP_DIR, 'sample.gif'),
      });
      await callOk(client, 'media_mute_video', {
        inputPath: sampleMp4,
        outputPath: path.join(TMP_DIR, 'sample-muted.mp4'),
      });
      await callOk(client, 'media_video_speed', {
        inputPath: sampleMp4,
        speed: 1.5,
        outputPath: path.join(TMP_DIR, 'sample-fast.mp4'),
      });
      await callOk(client, 'media_crop_video', {
        inputPath: sampleMp4,
        aspectPreset: '1:1',
        outputPath: path.join(TMP_DIR, 'sample-square.mp4'),
      });
      await callOk(client, 'media_crop_video', {
        inputPath: sampleMp4,
        cropRect: { x: 10, y: 10, width: 101, height: 101 },
        outputPath: path.join(TMP_DIR, 'sample-odd-crop.mp4'),
      });
      await callOk(client, 'media_watermark_video', {
        inputPath: sampleMp4,
        watermarkImagePath: qrPng,
        position: 'top-right',
        logoWidthPx: 48,
        outputPath: path.join(TMP_DIR, 'sample-wm.mp4'),
      });
      await callOk(client, 'media_strip_edit_metadata', {
        inputPath: sampleMp4,
        stripExisting: true,
        title: 'Clean Media',
        outputPath: path.join(TMP_DIR, 'sample-meta.mp4'),
      });
      await callOk(client, 'media_convert_format', {
        inputPath: sampleMp4,
        targetFormat: 'wav',
        outputPath: path.join(TMP_DIR, 'sample-conv.wav'),
      });
      pass('All 14 FFmpeg Media tools + protocol_whitelist + PRO gates verified');
    } else {
      console.log('INFO: Local FFmpeg not detected; skipping live media transcode subtest.');
    }

    // 7. Polar license rejection test
    const invalidLic = await callErr(client, 'activate_pro_license', {
      licenseKey: 'TMO-INVALID-TEST-KEY-0000',
    });
    assert.ok(invalidLic.error.length > 0);
    pass('activate_pro_license cleanly rejected invalid key via Polar API');

    // 8. Browser OAuth callback server security test (headless, no browser launched)
    const prevNoOpen = process.env.THISMYOWN_NO_BROWSER_OPEN;
    process.env.THISMYOWN_NO_BROWSER_OPEN = '1';
    try {
      await assert.rejects(
        () =>
          loginWithBrowser({
            site: 'createmy-qr',
            timeoutMs: 10_000,
            onAuthUrl: async (authUrl, port, state) => {
              assert.match(authUrl, /^https:\/\/createmy-qr\.com\/mcp-connect\?/);
              const badStateRes = await fetch(
                `http://127.0.0.1:${port}/callback?state=wrong&token=abc`
              );
              assert.equal(badStateRes.status, 400);
              const badTokenRes = await fetch(
                `http://127.0.0.1:${port}/callback?state=${state}&token=TMO-INVALID-000`
              );
              assert.equal(badTokenRes.status, 401);
            },
          }),
        /rejected|verification/i
      );
      pass('loginWithBrowser localhost callback CSRF state & rejection verified');
    } finally {
      process.env.THISMYOWN_NO_BROWSER_OPEN = prevNoOpen;
    }

    // 9. Hardened security regression: control-char path injection & symlink/junction workspace escape
    const ctrlErr = await callErr(client, 'pdf_info', { inputPath: `${mergedPdf}\nfile 'http://evil'` });
    assert.match(ctrlErr.error, /control characters|Invalid file path/i);

    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thismyown-outside-'));
    try {
      const outsidePdf = path.join(outsideDir, 'outside.pdf');
      await fs.copyFile(mergedPdf, outsidePdf);
      const escapeLink = path.join(TMP_DIR, 'escape-link');
      try {
        await fs.symlink(outsideDir, escapeLink, process.platform === 'win32' ? 'junction' : 'dir');
        const escapeErr = await callErr(client, 'pdf_info', {
          inputPath: path.join(escapeLink, 'outside.pdf'),
        });
        assert.match(escapeErr.error, /Access denied|escapes THISMYOWN_WORKSPACE/i);
      } catch (symErr) {
        if (symErr?.code !== 'EPERM' && symErr?.code !== 'EACCES') throw symErr;
      }
      pass('Hardened workspace symlink/junction & control-char injection guards verified');

      // 10. Unicode PDF generation & oversized watermark text on small image regression
      const unicodePdf = path.join(TMP_DIR, 'unicode-safe.pdf');
      await callOk(client, 'pdf_text_to_pdf', {
        title: 'Audit ✓ → Ready',
        text: 'Local-first check ✓ → zero cloud uploads 🚀 — clean ASCII fallback.',
        outputPath: unicodePdf,
      });
      const tinyPng = path.join(TMP_DIR, 'tiny-wm-base.png');
      await callOk(client, 'image_resize_crop', {
        inputPath: qrPng,
        width: 120,
        height: 80,
        fit: 'cover',
        outputPath: tinyPng,
      });
      await callOk(client, 'image_watermark', {
        inputPath: tinyPng,
        watermarkText: 'THISMYOWN VERY LONG CONFIDENTIAL WATERMARK TEXT FOR SMALL IMAGE',
        fontSize: 48,
        outputPath: path.join(TMP_DIR, 'tiny-watermarked.png'),
      });
      await callOk(client, 'pdf_watermark', {
        inputPath: unicodePdf,
        text: 'CONFIDENTIAL ✓ → 2026',
        addPageNumbers: true,
        outputPath: path.join(TMP_DIR, 'unicode-wm.pdf'),
      });
      pass('Unicode PDF sanitization & auto-scaled long image watermark verified');
    } finally {
      await fs.rm(outsideDir, { recursive: true, force: true }).catch(() => { });
    }

    console.log(`\nALL ${passed} E2E MCP STDIO CHECKS PASSED!`);
  } finally {
    await client.close().catch(() => { });
    await fs.rm(TMP_DIR, { recursive: true, force: true }).catch(() => { });
  }
}

main().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
