import { readFileSync } from 'node:fs';
import product from '../../version.json' with { type: 'json' };

// The server bundle includes the version it was built from, even when deployed
// without the source tree. Deployment metadata must not override that baseline.
const productVersion = product.version;
const development = { productVersion, releaseId: null, commit: null, tagVersion: null, artifactFileName: null };

export function releaseVersion(manifest: unknown) {
  if (!manifest || typeof manifest !== 'object') return development;
  const { releaseId, commit, tagVersion, artifactFileName, productVersion: declared } = manifest as Record<string, unknown>;
  if (declared !== undefined && declared !== productVersion) return development;
  if (typeof releaseId !== 'string' || typeof tagVersion !== 'string' || typeof artifactFileName !== 'string') return development;
  if (commit !== null && (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit))) return development;

  if (releaseId !== `v${productVersion}` || declared !== productVersion || !commit ||
      tagVersion !== releaseId || artifactFileName !== `silkreader-${productVersion}.tar.gz`) return development;
  return { productVersion, releaseId, commit, tagVersion, artifactFileName };
}

export function readReleaseVersion() {
  try {
    return releaseVersion(JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8')));
  } catch {
    return development;
  }
}
