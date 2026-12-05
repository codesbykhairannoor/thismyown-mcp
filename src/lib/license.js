import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const POLAR_ORG_ID = '62647e64-852a-4f1e-acb4-b742de8cbf6e';
export const POLAR_VALIDATE_URL =
  'https://api.polar.sh/v1/customer-portal/license-keys/validate';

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
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(record, null, 2), 'utf8');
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
        'User-Agent': 'thismyown-mcp/1.0.0',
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
 * Activate and persist a Polar PRO license key locally (~/.thismyown/license.json).
 */
export async function activateLicense(rawKey) {
  if (!rawKey || typeof rawKey !== 'string' || !rawKey.trim()) {
    return {
      pro: false,
      error: 'License key cannot be empty. Expected format like TMO-XXXX-XXXX-XXXX.',
    };
  }

  const check = await validateWithPolar(rawKey);
  if (!check.valid) {
    return {
      pro: false,
      error: check.reason,
      networkError: check.networkError,
    };
  }

  const savedTo = await writeStoredLicense(check.record);
  memoryCache = { ...check.record, source: 'polar_live' };
  return {
    pro: true,
    tier: 'PRO',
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
    return {
      pro: true,
      tier: 'PRO',
      source: envKey ? 'env_cached' : 'disk_cached',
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
    diskRecord.status === 'granted' &&
    diskRecord.organizationId === POLAR_ORG_ID &&
    diskRecord.verifiedAt
  ) {
    const ageMs = Date.now() - new Date(diskRecord.verifiedAt).getTime();
    const expired =
      diskRecord.expiresAt &&
      new Date(diskRecord.expiresAt).getTime() <= Date.now();
    if (!expired && ageMs < REVALIDATE_INTERVAL_MS) {
      memoryCache = diskRecord;
      return {
        pro: true,
        tier: 'PRO',
        source: envKey ? 'env_disk_cache' : 'disk_cache',
        maskedKey: diskRecord.maskedKey || maskLicenseKey(activeKey),
        expiresAt: diskRecord.expiresAt || null,
        verifiedAt: diskRecord.verifiedAt,
      };
    }
  }

  // Validate online with Polar
  const check = await validateWithPolar(activeKey);
  if (check.valid) {
    await writeStoredLicense(check.record).catch(() => {});
    memoryCache = check.record;
    return {
      pro: true,
      tier: 'PRO',
      source: envKey ? 'env_live' : 'disk_live',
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
