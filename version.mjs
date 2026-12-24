import { readFileSync } from 'node:fs';

function versionParts(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(value)) {
    throw new Error('version.json requires a three-part numeric version without a v prefix');
  }
  return value.split('.').map(BigInt);
}

export function readVersion(path = new URL('./version.json', import.meta.url)) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const current = versionParts(data?.version);
  if (Object.keys(data).some(key => key !== 'version' && key !== 'upgradeFrom')) {
    throw new Error('version.json must contain only version and upgradeFrom');
  }
  if (!Array.isArray(data.upgradeFrom) || new Set(data.upgradeFrom).size !== data.upgradeFrom.length) {
    throw new Error('version.json upgradeFrom must be an array of unique versions');
  }
  for (const source of data.upgradeFrom) {
    const parts = versionParts(source);
    const difference = parts.findIndex((part, i) => part !== current[i]);
    if (difference < 0 || parts[difference] > current[difference]) {
      throw new Error('version.json upgradeFrom must only list earlier versions');
    }
  }
  return { version: data.version, upgradeFrom: data.upgradeFrom };
}
