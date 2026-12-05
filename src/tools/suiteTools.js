import { z } from 'zod';
import { ok, fail, getWorkspaceRoot } from '../lib/security.js';
import {
  activateLicense,
  getLicenseStatus,
  getLicenseFilePath,
} from '../lib/license.js';
import { findMediaBinaries, detectGpuEncoders } from './mediaTools.js';
import { loginWithBrowser, SUITE_CONNECT_SITES } from '../lib/browserAuth.js';

export function registerSuiteTools(server, packageMeta) {
  server.registerTool(
    'thismyown_status',
    {
      title: 'Check ThisMyOwn MCP Status, Capabilities & PRO License',
      description:
        'Check local runtime capabilities (PDF, Sharp/libvips, QR/Barcode, local FFmpeg availability), workspace boundary, and active Free/PRO license status.',
      inputSchema: {
        refreshLicense: z
          .boolean()
          .optional()
          .default(false)
          .describe('Force live re-verification against Polar.sh license API'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ refreshLicense }) => {
      try {
        const [license, mediaBins] = await Promise.all([
          getLicenseStatus(Boolean(refreshLicense)),
          findMediaBinaries(),
        ]);
        const gpuEncoders = mediaBins.ffmpeg
          ? await detectGpuEncoders(mediaBins.ffmpeg)
          : { h264: [], hevc: [] };

        return ok({
          ok: true,
          server: packageMeta.name,
          version: packageMeta.version,
          mode: '100% Local-First (Zero File Upload)',
          workspaceRoot: getWorkspaceRoot() || '(unrestricted local filesystem)',
          licenseFile: getLicenseFilePath(),
          license,
          localEngines: {
            pdf: 'pdf-lib (always ready)',
            image: 'sharp / libvips (always ready)',
            qrAndBarcodes: 'bwip-js (always ready)',
            ffmpeg: mediaBins.ffmpeg || 'not detected (optional for media tools)',
            ffprobe: mediaBins.ffprobe || 'not detected (optional for media_info)',
            gpuEncoders,
          },
          privacySuiteApps: {
            handleMyFile: 'https://handlemyfile.com',
            helpMyImg: 'https://helpmyimg.com',
            solveMyMedia: 'https://solvemymedia.com',
            createMyQr: 'https://createmy-qr.com',
          },
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'activate_pro_license',
    {
      title: 'Activate ThisMyOwn PRO Polar License Key',
      description:
        'Verify and store a ThisMyOwn Polar.sh PRO license key (prefix TMO-...) on this device to unlock unlimited batch PDF/Image/QR processing, SVG vector exports, and 4K video output across thismyown-mcp.',
      inputSchema: {
        licenseKey: z
          .string()
          .min(6)
          .describe('Polar.sh license key (starts with TMO-)'),
      },
    },
    async ({ licenseKey }) => {
      try {
        const res = await activateLicense(licenseKey);
        if (!res.ok) {
          return fail(res.error || 'License activation failed.', {
            networkError: Boolean(res.networkError),
          });
        }
        return ok({
          ok: true,
          message: res.pro
            ? 'ThisMyOwn PRO verified and saved locally. Unlimited local MCP tools are now unlocked!'
            : 'ThisMyOwn Free account connected locally. Upgrade anytime on any suite site to unlock PRO.',
          ...res,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );

  server.registerTool(
    'login_thismyown',
    {
      title: '1-Click Browser Login (Connect ThisMyOwn Account)',
      description:
        'Open the user browser to sign in with Google/Email on any ThisMyOwn Privacy Suite website (handlemyfile, helpmyimg, solvemymedia, or createmy-qr) and automatically sync Free/PRO status back to local MCP — zero copy-paste required.',
      inputSchema: {
        site: z
          .enum(['handlemyfile', 'helpmyimg', 'solvemymedia', 'createmy-qr'])
          .optional()
          .default('handlemyfile')
          .describe('Which ThisMyOwn website portal to open for login'),
      },
    },
    async ({ site }) => {
      try {
        const result = await loginWithBrowser({ site });
        return ok({
          ok: true,
          message: result.pro
            ? `Logged in via ${site} as ${result.email || 'PRO user'}. Unlimited PRO tools unlocked!`
            : `Logged in via ${site} as ${result.email || 'Free user'}. Upgrade on ${SUITE_CONNECT_SITES[site]} anytime to unlock PRO automatically.`,
          ...result,
        });
      } catch (err) {
        return fail(err?.message || String(err));
      }
    }
  );
}
