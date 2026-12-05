#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createThisMyOwnServer, getPackageMeta } from '../src/server.js';
import {
  activateLicense,
  getLicenseStatus,
  getLicenseFilePath,
} from '../src/lib/license.js';
import { findMediaBinaries, detectGpuEncoders } from '../src/tools/mediaTools.js';
import { loginWithBrowser, SUITE_CONNECT_SITES } from '../src/lib/browserAuth.js';

function printHelp(meta) {
  console.log(`
${meta.name} v${meta.version} — 100% Local-First Privacy Suite MCP Server

USAGE:
  npx -y thismyown-mcp                 Start MCP server over stdio (default)
  npx -y thismyown-mcp serve           Start MCP server over stdio
  npx -y thismyown-mcp login           1-click browser login (handlemyfile, helpmyimg, solvemymedia, createmy-qr)
  npx -y thismyown-mcp status          Check license tier & local engines (FFmpeg, Sharp, PDF, QR)
  npx -y thismyown-mcp activate <KEY>  Activate & save Polar.sh PRO key (TMO-...) or session token
  npx -y thismyown-mcp --version       Print version
  npx -y thismyown-mcp --help          Print this help

MCP CLIENT CONFIG (Claude Desktop / Cursor / Antigravity / Windsurf):
{
  "mcpServers": {
    "thismyown": {
      "command": "npx",
      "args": ["-y", "thismyown-mcp"],
      "env": {
        "THISMYOWN_LICENSE_KEY": "TMO-OPTIONAL-PRO-KEY"
      }
    }
  }
}

Suite Apps (Browser WebMCP & Remote Fallback):
  PDF & Docs   : https://handlemyfile.com
  Images & AI  : https://helpmyimg.com
  Video/Audio  : https://solvemymedia.com
  QR & Barcode : https://createmy-qr.com
`.trim());
}

async function runStatus(meta) {
  const [license, mediaBins] = await Promise.all([
    getLicenseStatus(true),
    findMediaBinaries(),
  ]);
  const gpuEncoders = mediaBins.ffmpeg
    ? await detectGpuEncoders(mediaBins.ffmpeg)
    : { h264: [], hevc: [] };
  console.log(
    JSON.stringify(
      {
        server: meta.name,
        version: meta.version,
        licenseFile: getLicenseFilePath(),
        license,
        engines: {
          pdf: 'ready (pdf-lib)',
          image: 'ready (sharp / libvips)',
          qrAndBarcode: 'ready (bwip-js)',
          ffmpeg: mediaBins.ffmpeg || null,
          ffprobe: mediaBins.ffprobe || null,
          gpuEncoders,
        },
      },
      null,
      2
    )
  );
}

async function runActivate(key) {
  if (!key) {
    console.error('Error: Missing license key. Usage: thismyown-mcp activate TMO-XXXX-...');
    process.exit(1);
  }
  const result = await activateLicense(key);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exit(1);
  }
}

async function runLogin(cliArgs) {
  const siteIdx = cliArgs.indexOf('--site');
  const site = siteIdx >= 0 && cliArgs[siteIdx + 1] ? cliArgs[siteIdx + 1] : 'handlemyfile';
  if (!SUITE_CONNECT_SITES[site]) {
    console.error(
      `Invalid --site "${site}". Valid options: ${Object.keys(SUITE_CONNECT_SITES).join(', ')}`
    );
    process.exit(1);
  }
  const result = await loginWithBrowser({
    site,
    onAuthUrl: (url) => {
      console.error(`Opening browser to connect via ${site}: ${url}`);
      console.error('Waiting for authorization in your browser...');
    },
  });
  console.log(JSON.stringify(result, null, 2));
}

async function runStdioServer() {
  const { server, meta } = await createThisMyOwnServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  if (process.env.THISMYOWN_DEBUG === '1') {
    console.error(`[${meta.name}] v${meta.version} stdio MCP server listening.`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'serve';
  const meta = await getPackageMeta();

  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp(meta);
    return;
  }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(meta.version);
    return;
  }
  if (cmd === 'status') {
    await runStatus(meta);
    return;
  }
  if (cmd === 'login') {
    await runLogin(args.slice(1));
    return;
  }
  if (cmd === 'activate') {
    await runActivate(args[1]);
    return;
  }
  if (cmd === 'serve') {
    await runStdioServer();
    return;
  }

  console.error(`Unknown command: "${cmd}". Run with --help for usage.`);
  process.exit(1);
}

main().catch((err) => {
  console.error('[thismyown-mcp] Fatal error:', err?.stack || err);
  process.exit(1);
});
