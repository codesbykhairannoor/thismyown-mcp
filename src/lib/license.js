import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const POLAR_ORG_ID = '62647e64-852a-4f1e-acb4-b742de8cbf6e';
export const POLAR_VALIDATE_URL =
  'https://api.polar.sh/v1/customer-portal/license-keys/validate';
export const MCP_AUTH_VERIFY_URL =
  'https://handlemyfile.com/api/mcp-connect-token?verify=1';

const REVALIDATE_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
const OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days offline grace for already-verified local key

let memoryCache = null;

export function getLicenseFilePath() {
  const customDir = process.env.THISMYOWN_CONFIG_DIR?.trim();
  const baseDir = customDir
    ? path.resolve(customDir)
    : path.join(os.homedir(), '.thismyown');
  return path.join(baseDir, 'license.json');
}

export function maskLicenseKey(key) {
  if (!key || typeof key !== 'string') return '';
  const trimmed = key.trim();
  if (trimmed.length <= 10) return `${trimmed.slice(0, 4)}****`;
  return `${trimmed.slice(0, 8)}...${trimmed.slice(-4)}`;
}

async function readStoredLicense() {
  const filePath = getLicenseFilePath();
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function writeStoredLicense(record) {
  const filePath = getLicenseFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await fs.writeFile(filePath, JSON.stringify(record, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  return filePath;
}

/**
 * Validate a Polar license key directly against Polar's public Customer Portal API.
 * No organization secret token is needed on user machines.
 */
async function validateWithPolar(rawKey) {
  const key = rawKey.trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(POLAR_VALIDATE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'thismyown-mcp/1.4.4',
      },
      body: JSON.stringify({
        key,
        organization_id: POLAR_ORG_ID,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        detail = errJson?.detail || errJson?.error || detail;
      } catch {
        // ignore body parse failure
      }
      return {
        valid: false,
        networkError: false,
        reason: `License validation rejected by Polar (${detail}).`,
      };
    }

    const data = await res.json();
    if (data?.status !== 'granted' || data?.organization_id !== POLAR_ORG_ID) {
      return {
        valid: false,
        networkError: false,
        reason: `License key is not active (status: ${data?.status || 'unknown'}).`,
      };
    }

    if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) {
      return {
        valid: false,
        networkError: false,
        reason: `License key expired on ${data.expires_at}.`,
      };
    }

    return {
      valid: true,
      networkError: false,
      record: {
        key,
        maskedKey: maskLicenseKey(key),
        status: data.status,
        organizationId: data.organization_id,
        benefitId: data.benefit_id || null,
        expiresAt: data.expires_at || null,
        limitActivations: data.limit_activations ?? null,
        usage: data.usage ?? null,
        verifiedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      valid: false,
      networkError: true,
      reason: err?.name === 'AbortError'
        ? 'Polar API request timed out.'
        : `Network error contacting Polar: ${err?.message || String(err)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Validate a signed ThisMyOwn 1-click browser login token (TMO_AUTH_...)
 * against the central Firebase-backed endpoint (returns live FREE or PRO tier).
 */
async function validateSessionToken(rawToken) {
  const token = rawToken.trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(MCP_AUTH_VERIFY_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': 'thismyown-mcp/1.4.4',
      },
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.valid) {
      return {
        valid: false,
        networkError: false,
        reason: data?.error || `Session token rejected (HTTP ${res.status}).`,
      };
    }

    const isPro = Boolean(data.pro);
    return {
      valid: true,
      networkError: false,
      record: {
        key: token,
        tokenType: 'session',
        maskedKey: maskLicenseKey(token),
        email: data.email || null,
        uid: data.uid || null,
        status: isPro ? 'granted' : 'free',
        pro: isPro,
        organizationId: POLAR_ORG_ID,
        expiresAt: data.expiresAt || null,
        verifiedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      valid: false,
      networkError: true,
      reason:
        err?.name === 'AbortError'
          ? 'ThisMyOwn Auth request timed out.'
          : `Network error contacting ThisMyOwn Auth: ${err?.message || String(err)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function validateCredential(rawKey) {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith('TMO_AUTH_')) {
    return validateSessionToken(trimmed);
  }
  return validateWithPolar(trimmed);
}

/**
 * Activate and persist a Polar PRO license key (TMO-...) or 1-click session token (TMO_AUTH_...) locally (~/.thismyown/license.json).
 */
export async function activateLicense(rawKey) {
  if (!rawKey || typeof rawKey !== 'string' || !rawKey.trim()) {
    return {
      ok: false,
      pro: false,
      error: 'License key or session token cannot be empty.',
    };
  }

  const check = await validateCredential(rawKey);
  if (!check.valid) {
    return {
      ok: false,
      pro: false,
      error: check.reason,
      networkError: check.networkError,
    };
  }

  const savedTo = await writeStoredLicense(check.record);
  memoryCache = { ...check.record, source: 'live' };
  const isPro = check.record.status === 'granted';
  return {
    ok: true,
    connected: true,
    pro: isPro,
    tier: isPro ? 'PRO' : 'FREE',
    email: check.record.email || null,
    maskedKey: check.record.maskedKey,
    expiresAt: check.record.expiresAt,
    verifiedAt: check.record.verifiedAt,
    savedTo,
  };
}

/**
 * Resolve current Free vs PRO tier status.
 */
export async function getLicenseStatus(forceRefresh = false) {
  const envKey = process.env.THISMYOWN_LICENSE_KEY?.trim();
  const diskRecord = await readStoredLicense();
  const activeKey = envKey || diskRecord?.key || '';

  if (!activeKey) {
    return {
      pro: false,
      tier: 'FREE',
      source: 'none',
      maskedKey: null,
      expiresAt: null,
      message:
        'Running on Free tier. Activate a ThisMyOwn PRO key (TMO-...) via activate_pro_license or https://handlemyfile.com/pricing',
    };
  }

  // Fast memory cache hit unless forced or env key changed
  if (
    !forceRefresh &&
    memoryCache &&
    memoryCache.key === activeKey &&
    Date.now() - new Date(memoryCache.verifiedAt).getTime() < REVALIDATE_INTERVAL_MS
  ) {
    const isPro = memoryCache.status === 'granted';
    return {
      pro: isPro,
      tier: isPro ? 'PRO' : 'FREE',
      source: envKey ? 'env_cached' : 'disk_cached',
      email: memoryCache.email || null,
      maskedKey: memoryCache.maskedKey,
      expiresAt: memoryCache.expiresAt,
      verifiedAt: memoryCache.verifiedAt,
    };
  }

  // Check fresh disk cache if it matches the active key
  if (
    !forceRefresh &&
    diskRecord &&
    diskRecord.key === activeKey &&
    (diskRecord.status === 'granted' || diskRecord.status === 'free') &&
    diskRecord.organizationId === POLAR_ORG_ID &&
    diskRecord.verifiedAt
  ) {
    const ageMs = Date.now() - new Date(diskRecord.verifiedAt).getTime();
    const expired =
      diskRecord.expiresAt &&
      new Date(diskRecord.expiresAt).getTime() <= Date.now();
    if (!expired && ageMs < REVALIDATE_INTERVAL_MS) {
      memoryCache = diskRecord;
      const isPro = diskRecord.status === 'granted';
      return {
        pro: isPro,
        tier: isPro ? 'PRO' : 'FREE',
        source: envKey ? 'env_disk_cache' : 'disk_cache',
        email: diskRecord.email || null,
        maskedKey: diskRecord.maskedKey || maskLicenseKey(activeKey),
        expiresAt: diskRecord.expiresAt || null,
        verifiedAt: diskRecord.verifiedAt,
      };
    }
  }

  // Validate online with Polar or ThisMyOwn Auth Bridge
  const check = await validateCredential(activeKey);
  if (check.valid) {
    await writeStoredLicense(check.record).catch(() => { });
    memoryCache = check.record;
    const isPro = check.record.status === 'granted';
    return {
      pro: isPro,
      tier: isPro ? 'PRO' : 'FREE',
      source: envKey ? 'env_live' : 'disk_live',
      email: check.record.email || null,
      maskedKey: check.record.maskedKey,
      expiresAt: check.record.expiresAt,
      verifiedAt: check.record.verifiedAt,
    };
  }

  // Offline grace period if previously verified on this device
  if (
    check.networkError &&
    diskRecord &&
    diskRecord.key === activeKey &&
    diskRecord.status === 'granted' &&
    diskRecord.verifiedAt
  ) {
    const ageMs = Date.now() - new Date(diskRecord.verifiedAt).getTime();
    const expired =
      diskRecord.expiresAt &&
      new Date(diskRecord.expiresAt).getTime() <= Date.now();
    if (!expired && ageMs < OFFLINE_GRACE_MS) {
      memoryCache = diskRecord;
      return {
        pro: true,
        tier: 'PRO',
        source: 'offline_grace',
        maskedKey: diskRecord.maskedKey || maskLicenseKey(activeKey),
        expiresAt: diskRecord.expiresAt || null,
        verifiedAt: diskRecord.verifiedAt,
        warning: `Offline grace mode (${check.reason})`,
      };
    }
  }

  return {
    pro: false,
    tier: 'FREE',
    source: envKey ? 'env_invalid' : 'disk_invalid',
    maskedKey: maskLicenseKey(activeKey),
    expiresAt: null,
    error: check.reason,
  };
}

/**
 * Helper to enforce PRO gating on premium batch/vector/high-volume operations.
 */
export async function requirePro(featureLabel) {
  const status = await getLicenseStatus();
  if (status.pro) {
    return { allowed: true, status };
  }
  return {
    allowed: false,
    status,
    upgradeMessage: `${featureLabel} requires a ThisMyOwn PRO license (Polar key TMO-...). One PRO pass unlocks all 4 Privacy Suite apps (HandleMyFile, HelpMyIMG, SolveMyMedia, CreateMy-QR) + local MCP PRO tools. Get a key at https://handlemyfile.com/pricing or https://createmy-qr.com/pricing, then run activate_pro_license or 'npx thismyown-mcp activate TMO-YOUR-KEY'.`,
  };
}
