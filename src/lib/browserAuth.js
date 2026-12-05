import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { activateLicense } from './license.js';

export const SUITE_CONNECT_SITES = {
  handlemyfile: 'https://handlemyfile.com/mcp-connect',
  helpmyimg: 'https://helpmyimg.com/mcp-connect/',
  solvemymedia: 'https://solvemymedia.com/mcp-connect',
  'createmy-qr': 'https://createmy-qr.com/mcp-connect',
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const CALLBACK_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function openBrowserUrl(targetUrl) {
  if (process.env.THISMYOWN_NO_BROWSER_OPEN === '1') {
    return;
  }
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', targetUrl], { windowsHide: true }, () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', [targetUrl], () => {});
  } else {
    execFile('xdg-open', [targetUrl], () => {});
  }
}

function renderHtmlResult(title, message, success = true) {
  const accent = success ? '#10b981' : '#ef4444';
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${safeTitle}</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1120;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:460px;padding:32px;border-radius:16px;background:#111827;border:1px solid #1f2937;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.4);">
    <div style="width:48px;height:48px;border-radius:999px;margin:0 auto 16px;background:${accent}22;color:${accent};display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;">${success ? '✓' : '!'}</div>
    <h1 style="margin:0 0 10px;font-size:22px;">${safeTitle}</h1>
    <p style="margin:0;color:#94a3b8;line-height:1.6;font-size:14px;">${safeMessage}</p>
  </div>
</body>
</html>`;
}

/**
 * Start a short-lived localhost callback server, open the chosen ThisMyOwn website `/mcp-connect`,
 * and wait for the browser OAuth/account token callback.
 */
export async function loginWithBrowser({
  site = 'handlemyfile',
  timeoutMs = 180_000,
  onAuthUrl = null,
} = {}) {
  const baseUrl = SUITE_CONNECT_SITES[site];
  if (!baseUrl) {
    throw new Error(
      `Unsupported site "${site}". Choose one of: ${Object.keys(SUITE_CONNECT_SITES).join(', ')}`
    );
  }

  const expectedState = crypto.randomBytes(16).toString('hex');

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      server.close(() => {});
      if (err) reject(err);
      else resolve(result);
    };

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not found');
          return;
        }

        const state = reqUrl.searchParams.get('state') || '';
        const token = reqUrl.searchParams.get('token') || '';
        if (!timingSafeMatch(state, expectedState) || !token) {
          res.writeHead(400, CALLBACK_HEADERS);
          res.end(
            renderHtmlResult(
              'Authorization Failed',
              'Missing or mismatched state/token. Please retry login from your terminal or AI assistant.',
              false
            )
          );
          return;
        }

        const activated = await activateLicense(token);
        if (!activated.ok) {
          res.writeHead(401, CALLBACK_HEADERS);
          res.end(
            renderHtmlResult(
              'Verification Failed',
              activated.error || 'Could not verify your session token.',
              false
            )
          );
          finish(new Error(activated.error || 'Session verification failed.'));
          return;
        }

        res.writeHead(200, CALLBACK_HEADERS);
        res.end(
          renderHtmlResult(
            'Connected to ThisMyOwn MCP!',
            `Account ${activated.email || ''} (${activated.tier}) is now linked locally. You can close this tab and return to your AI assistant.`,
            true
          )
        );
        finish(null, { site, authUrl: `${baseUrl}?port=${server.address().port}&state=${expectedState}`, ...activated });
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal error');
        finish(err);
      }
    });

    server.on('error', (err) => finish(err));

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const authUrl = `${baseUrl}?port=${port}&state=${expectedState}`;

      if (typeof onAuthUrl === 'function') {
        onAuthUrl(authUrl, port, expectedState);
      }
      openBrowserUrl(authUrl);

      timer = setTimeout(() => {
        finish(
          new Error(
            `Browser login timed out after ${Math.round(timeoutMs / 1000)}s. You can open ${authUrl} manually or run 'npx -y thismyown-mcp activate <KEY>'.`
          )
        );
      }, timeoutMs);
    });
  });
}
