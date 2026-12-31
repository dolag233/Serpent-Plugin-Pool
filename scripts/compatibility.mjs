// Source entries describe the newest release. History runs from oldest to newest.
function pin({ version, releaseTag, minSerpent = '*', runtimeMode, assets, v1Fallback }) {
  return { version, releaseTag, minSerpent, runtimeMode, assets, ...(v1Fallback ? { v1Fallback: true } : {}) };
}

function support(release) {
  const range = (release.minSerpent ?? '*').trim().replace(/\s+/gu, ' ');
  const platforms = release.assets.map(asset => asset.platform).sort().join(',');
  return range + ':' + platforms;
}

// Display copy and download sizes can be corrected without replacing a package.
function packageIdentity(release, correctRange) {
  const files = release.assets.map(asset => [asset.platform, asset.fileName, asset.sha256]).sort();
  return JSON.stringify([release.version, release.releaseTag, release.runtimeMode, correctRange ? null : support(release), files]);
}

export function retainHistory(entry, previous, correctRange = false) {
  if (!previous || previous.repo !== entry.repo) return entry;
  const others = previous.releases ?? [];
  const old = [...others.filter(r => r.v1Fallback), previous, ...others.filter(r => !r.v1Fallback)];
  for (const release of [entry, ...(entry.releases ?? [])]) {
    const published = old.find(item => item.version === release.version || item.releaseTag === release.releaseTag);
    if (published && packageIdentity(published, correctRange) !== packageIdentity(release, correctRange)) {
      throw new Error(entry.id + ' ' + release.version + ' conflicts with a published package. Use a new version and tag.');
    }
  }
  const latest = old.at(-1);
  if (latest.version === entry.version) {
    // An omitted field is common when a release bot rewrites the whole entry.
    if (entry.releases === undefined && old.length > 1) {
      return { ...entry, releases: old.slice(0, -1).map(pin) };
    }
    return entry;
  }
  if (old.some(item => item.version === entry.version)) {
    throw new Error(entry.id + ' cannot reuse a historical version as a new release.');
  }
  const history = old.slice(0, -1);
  if (support(latest) !== support(entry)) history.push(latest);
  const pins = new Map(history.map(release => [release.version, pin(release)]));
  for (const release of entry.releases ?? []) pins.set(release.version, release);
  if (!pins.size) return entry;
  return { ...entry, releases: [...pins.values()] };
}

// Readers without version selection see only the legacy-compatible first pin.
export function projectCatalogEntry(entry) {
  if (!entry.releases?.length) return entry;
  const first = entry.releases.find(release => !release.v1Fallback);
  if (!first) return entry;
  return { ...entry, ...pin(first), releases: [...entry.releases.filter(r => r !== first), pin(entry)] };
}

// Strict V1 clients have no pre-download host check. Do not advertise a plugin
// whose lower bound is above the last V1 host, even when there is no fallback.
export function availableToV1(range = '*') {
  return range.split('||').some(branch => branch.trim().split(/\s+/u).every(term => {
    const lower = /^(>=|>|=)?(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?/u.exec(term);
    if (!lower) return true;
    const [, operator, major, minor, patch, prerelease] = lower;
    if (+major !== 0) return false;
    if (+minor !== 4) return +minor < 4;
    return +patch === 0 && (operator !== '>' || Boolean(prerelease));
  }));
}
