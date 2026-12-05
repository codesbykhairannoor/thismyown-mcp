import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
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
      version: pkg.version || '1.0.0',
    };
  } catch {
    return { name: 'thismyown-mcp', version: '1.0.0' };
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
      },
      instructions:
        'ThisMyOwn Local MCP processes PDF, Image, QR/Barcode, and Audio/Video files 100% locally on disk with zero file uploads. Free limits apply to large batch operations and SVG vector exports; activate a Polar PRO key (TMO-...) via activate_pro_license to unlock unlimited local workflows.',
    }
  );

  registerPdfTools(server);
  registerImageTools(server);
  registerQrTools(server);
  registerMediaTools(server);
  registerSuiteTools(server, meta);

  return { server, meta };
}
