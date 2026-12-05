import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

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

function textPreview(obj) {
  return JSON.stringify(obj).slice(0, 300);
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
    { name: 'thismyown-e2e-client', version: '1.0.0' },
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

    // 1. Tool discovery
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    const expected = [
      'activate_pro_license',
      'barcode_generate',
      'image_batch_process',
      'image_compress_convert',
      'image_info',
      'image_resize_crop',
      'media_compress_video',
      'media_info',
      'media_to_gif',
      'media_trim_extract_audio',
      'pdf_compress',
      'pdf_info',
      'pdf_merge',
      'pdf_rotate',
      'pdf_split',
      'pdf_strip_metadata',
      'pdf_text_to_pdf',
      'qr_batch_generate',
      'qr_generate',
      'thismyown_status',
    ];
    assert.deepEqual(names, expected, 'All 20 MCP tools should be registered');
    pass('listTools returned all 20 tools');

    // 2. Suite status
    const status = await callOk(client, 'thismyown_status', {});
    assert.equal(status.license.tier, 'FREE');
    assert.equal(status.workspaceRoot, TMP_DIR);
    pass('thismyown_status confirmed FREE tier + workspace lock');

    // 3. Workspace security boundary guard
    const outsideAttempt = await callErr(client, 'pdf_info', {
      inputPath: path.join(ROOT_DIR, 'package.json'),
    });
    assert.match(outsideAttempt.error, /Access denied/);
    pass('Workspace boundary guard blocked out-of-workspace read');

    // 4. PDF tools end-to-end
    const pdfA = path.join(TMP_DIR, 'docA.pdf');
    const pdfB = path.join(TMP_DIR, 'docB.pdf');
    await callOk(client, 'pdf_text_to_pdf', {
      title: 'Document A',
      text: 'Hello from ThisMyOwn Privacy Suite MCP. Page 1 test content.',
      outputPath: pdfA,
    });
    await callOk(client, 'pdf_text_to_pdf', {
      title: 'Document B',
      text: 'Second PDF document for merge and split verification.',
      outputPath: pdfB,
    });
    const infoA = await callOk(client, 'pdf_info', { inputPath: pdfA });
    assert.equal(infoA.pageCount, 1);
    assert.equal(infoA.metadata.title, 'Document A');
    pass('pdf_text_to_pdf + pdf_info verified');

    const rotatedA = path.join(TMP_DIR, 'docA-rot.pdf');
    await callOk(client, 'pdf_rotate', {
      inputPath: pdfA,
      angle: 90,
      outputPath: rotatedA,
    });
    const sanitizedA = path.join(TMP_DIR, 'docA-clean.pdf');
    const stripRes = await callOk(client, 'pdf_strip_metadata', {
      inputPath: rotatedA,
      outputPath: sanitizedA,
    });
    assert.equal(stripRes.strippedPreviousValues.title, 'Document A');
    const cleanInfo = await callOk(client, 'pdf_info', { inputPath: sanitizedA });
    assert.equal(cleanInfo.metadata.title, null);
    pass('pdf_rotate + pdf_strip_metadata verified');

    const mergedPdf = path.join(TMP_DIR, 'merged.pdf');
    const mergeRes = await callOk(client, 'pdf_merge', {
      inputPaths: [sanitizedA, pdfB],
      outputPath: mergedPdf,
    });
    assert.equal(mergeRes.totalPages, 2);

    const perPageDir = path.join(TMP_DIR, 'split-pages');
    const splitRes = await callOk(client, 'pdf_split', {
      inputPath: mergedPdf,
      pages: '1-2',
      mode: 'per_page',
      outputDir: perPageDir,
    });
    assert.equal(splitRes.filesCreated, 2);

    const compPdf = path.join(TMP_DIR, 'merged-comp.pdf');
    await callOk(client, 'pdf_compress', {
      inputPath: mergedPdf,
      preset: 'structural',
      outputPath: compPdf,
    });
    pass('pdf_merge + pdf_split + pdf_compress verified');

    // PRO gate on >3 PDF merge
    const mergeGate = await callErr(client, 'pdf_merge', {
      inputPaths: [pdfA, pdfB, pdfA, pdfB],
    });
    assert.equal(mergeGate.proRequired, true);
    pass('pdf_merge Free limit (>3 files) PRO gate verified');

    // 5. QR & Barcode tools
    const qrPng = path.join(TMP_DIR, 'qr.png');
    await callOk(client, 'qr_generate', {
      text: 'https://handlemyfile.com',
      format: 'png',
      scale: 6,
      outputPath: qrPng,
    });
    const barcodePng = path.join(TMP_DIR, 'barcode.png');
    await callOk(client, 'barcode_generate', {
      text: 'TMO-2026-001',
      symbology: 'code128',
      format: 'png',
      outputPath: barcodePng,
    });
    const qrBatchDir = path.join(TMP_DIR, 'qr-batch');
    const qrBatchRes = await callOk(client, 'qr_batch_generate', {
      items: [
        { filename: 'one', text: 'https://handlemyfile.com' },
        { filename: 'two', text: 'https://helpmyimg.com' },
      ],
      outputDir: qrBatchDir,
    });
    assert.equal(qrBatchRes.count, 2);

    const qrSvgGate = await callErr(client, 'qr_generate', {
      text: 'https://createmy-qr.com',
      format: 'svg',
      outputPath: path.join(TMP_DIR, 'qr.svg'),
    });
    assert.equal(qrSvgGate.proRequired, true);
    pass('qr_generate + barcode_generate + qr_batch_generate + SVG PRO gate verified');

    // 6. Image tools (using generated qr.png & barcode.png)
    const imgInfo = await callOk(client, 'image_info', { inputPath: qrPng });
    assert.equal(imgInfo.format, 'png');
    assert.ok(imgInfo.width > 50);

    const webpOut = path.join(TMP_DIR, 'qr.webp');
    await callOk(client, 'image_compress_convert', {
      inputPath: qrPng,
      format: 'webp',
      quality: 80,
      outputPath: webpOut,
    });

    const resizedOut = path.join(TMP_DIR, 'qr-128.png');
    const resizeRes = await callOk(client, 'image_resize_crop', {
      inputPath: qrPng,
      width: 128,
      height: 128,
      grayscale: true,
      outputPath: resizedOut,
    });
    assert.equal(resizeRes.width, 128);

    const imgBatchRes = await callOk(client, 'image_batch_process', {
      inputPaths: [qrPng, barcodePng],
      outputDir: path.join(TMP_DIR, 'img-batch'),
      format: 'webp',
    });
    assert.equal(imgBatchRes.processedCount, 2);

    const imgBatchGate = await callErr(client, 'image_batch_process', {
      inputPaths: [qrPng, barcodePng, resizedOut],
      format: 'webp',
    });
    assert.equal(imgBatchGate.proRequired, true);
    pass('image_info + image_compress_convert + image_resize_crop + batch PRO gate verified');

    // 7. Media tools (if FFmpeg detected locally)
    const ffmpegBin = status.localEngines.ffmpeg;
    if (ffmpegBin && !ffmpegBin.includes('not detected')) {
      const sampleMp4 = path.join(TMP_DIR, 'sample.mp4');
      await execFileAsync(ffmpegBin, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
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
      assert.ok(mInfo.durationSec >= 0.8);

      const mComp = await callOk(client, 'media_compress_video', {
        inputPath: sampleMp4,
        crf: 28,
        preset: 'ultrafast',
        outputPath: path.join(TMP_DIR, 'sample-comp.mp4'),
      });
      assert.ok(mComp.outputPath.endsWith('sample-comp.mp4'));

      const mAudio = await callOk(client, 'media_trim_extract_audio', {
        inputPath: sampleMp4,
        action: 'extract_audio',
        audioFormat: 'mp3',
        outputPath: path.join(TMP_DIR, 'sample-audio.mp3'),
      });
      assert.ok(mAudio.outputBytes > 100);

      const mGif = await callOk(client, 'media_to_gif', {
        inputPath: sampleMp4,
        durationSec: 1,
        fps: 10,
        width: 240,
        outputPath: path.join(TMP_DIR, 'sample.gif'),
      });
      assert.ok(mGif.outputBytes > 100);
      pass('media_info + media_compress_video + media_trim_extract_audio + media_to_gif verified');
    } else {
      console.log('INFO: Local FFmpeg not detected; skipping live media transcode subtest.');
    }

    // 8. Polar license check handles invalid key cleanly without crashing
    const invalidLic = await callErr(client, 'activate_pro_license', {
      licenseKey: 'TMO-INVALID-TEST-KEY-0000',
    });
    assert.ok(invalidLic.error.length > 0);
    pass('activate_pro_license cleanly rejected invalid key via Polar API');

    console.log(`\nALL ${passed} E2E MCP STDIO CHECKS PASSED!`);
  } finally {
    await client.close().catch(() => {});
    await fs.rm(TMP_DIR, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
