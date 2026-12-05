import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Resolve workspace root if THISMYOWN_WORKSPACE is set.
 * When unset, local MCP server can operate on any user-specified local path.
 */
export function getWorkspaceRoot() {
  const raw = process.env.THISMYOWN_WORKSPACE?.trim();
  return raw ? path.resolve(raw) : null;
}

/**
 * Guard a resolved path against optional THISMYOWN_WORKSPACE root.
 */
export function assertWithinWorkspace(targetPath) {
  const root = getWorkspaceRoot();
  if (!root) return path.resolve(targetPath);

  const resolved = path.resolve(targetPath);
  const rel = path.relative(root, resolved);
  const isInside =
    rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));

  if (!isInside) {
    throw new Error(
      `Access denied: path "${resolved}" is outside THISMYOWN_WORKSPACE ("${root}").`
    );
  }
  return resolved;
}

/**
 * Resolve an input path, enforce workspace boundary, and ensure the file exists.
 */
export async function resolveSafeInput(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error('Input file path is required.');
  }
  const resolved = assertWithinWorkspace(inputPath);
  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch {
    throw new Error(`Input file not found: ${resolved}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Path is not a file: ${resolved}`);
  }
  return { path: resolved, size: stat.size };
}

/**
 * Resolve multiple input files safely.
 */
export async function resolveSafeInputs(inputPaths) {
  if (!Array.isArray(inputPaths) || inputPaths.length === 0) {
    throw new Error('At least one input file path is required.');
  }
  const results = [];
  for (const p of inputPaths) {
    results.push(await resolveSafeInput(p));
  }
  return results;
}

/**
 * Derive or validate an output file path and ensure its parent directory exists.
 */
export async function resolveSafeOutput(
  outputPath,
  referenceInputPath,
  defaultSuffix = '-output',
  extOverride = null
) {
  let target;
  if (outputPath && typeof outputPath === 'string' && outputPath.trim()) {
    target = assertWithinWorkspace(outputPath.trim());
  } else {
    if (!referenceInputPath) {
      throw new Error('Either outputPath or referenceInputPath must be provided.');
    }
    const parsed = path.parse(path.resolve(referenceInputPath));
    const ext = extOverride
      ? extOverride.startsWith('.')
        ? extOverride
        : `.${extOverride}`
      : parsed.ext;
    target = assertWithinWorkspace(
      path.join(parsed.dir, `${parsed.name}${defaultSuffix}${ext}`)
    );
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  return target;
}

/**
 * Resolve an output directory path safely and ensure it exists.
 */
export async function resolveSafeOutputDir(outputDir, referenceInputPath, defaultFolderName = 'thismyown-output') {
  let target;
  if (outputDir && typeof outputDir === 'string' && outputDir.trim()) {
    target = assertWithinWorkspace(outputDir.trim());
  } else if (referenceInputPath) {
    const parent = path.dirname(path.resolve(referenceInputPath));
    target = assertWithinWorkspace(path.join(parent, defaultFolderName));
  } else {
    target = assertWithinWorkspace(path.join(process.cwd(), defaultFolderName));
  }
  await fs.mkdir(target, { recursive: true });
  return target;
}

/**
 * Human-readable byte formatting.
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[idx]}`;
}

/**
 * Build standard MCP JSON text success result.
 */
export function ok(payload) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

/**
 * Build standard MCP JSON text error result.
 */
export function fail(message, extra = {}) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            ok: false,
            error: message,
            ...extra,
          },
          null,
          2
        ),
      },
    ],
  };
}
