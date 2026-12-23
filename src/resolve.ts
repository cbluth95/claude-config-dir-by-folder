import * as path from 'path';

export interface ResolveOptions {
  /** Absolute file-system paths of the open workspace folders. */
  folders: readonly string[];
  /** Raw `claudeConfigDirByFolder.mapping` setting: folder path -> config dir. */
  mapping: Readonly<Record<string, unknown>>;
  platform?: NodeJS.Platform;
  homedir: string;
}

export interface FolderMatch {
  /** Workspace folder that matched. */
  folder: string;
  /** Mapping key (as written in settings) that matched. */
  key: string;
  /** Expanded, absolute config directory for that key. */
  configDir: string;
}

export type Resolution =
  | { kind: 'none'; matches: [] }
  | { kind: 'match'; configDir: string; matches: FolderMatch[] }
  | { kind: 'conflict'; matches: FolderMatch[] };

function pathFor(platform: NodeJS.Platform): path.PlatformPath {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** Expand `~`, `~/x`, and `${userHome}` at the start of a path. */
export function expandHome(p: string, homedir: string, platform: NodeJS.Platform = process.platform): string {
  const P = pathFor(platform);
  if (p === '~') {
    return homedir;
  }
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return P.join(homedir, p.slice(2));
  }
  if (p.startsWith('${userHome}')) {
    return P.join(homedir, p.slice('${userHome}'.length));
  }
  return p;
}

/**
 * Canonical form used only for comparisons: absolute, trailing separators
 * stripped, and case-folded with uniform separators on Windows.
 */
export function normalizeForCompare(p: string, platform: NodeJS.Platform = process.platform): string {
  const P = pathFor(platform);
  let n = P.resolve(p);
  if (platform === 'win32') {
    n = n.replace(/\//g, '\\').toLowerCase();
  }
  const root = P.parse(n).root;
  while (n.length > root.length && (n.endsWith('/') || n.endsWith('\\'))) {
    n = n.slice(0, -1);
  }
  return n;
}

function isAtOrBelow(folder: string, key: string, sep: string): boolean {
  if (folder === key) {
    return true;
  }
  const prefix = key.endsWith('/') || key.endsWith('\\') ? key : key + sep;
  return folder.startsWith(prefix);
}

/**
 * Resolve which CLAUDE_CONFIG_DIR applies to a set of workspace folders.
 *
 * - Each folder takes the longest mapping key it is at or below.
 * - Folders that match nothing are ignored (they keep the default dir).
 * - If matched folders disagree on the config dir, the result is a conflict
 *   and nothing should be applied.
 */
export function resolveConfigDir(opts: ResolveOptions): Resolution {
  const platform = opts.platform ?? process.platform;
  const P = pathFor(platform);
  const entries = Object.entries(opts.mapping)
    .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== '' && e[0].trim() !== '')
    .map(([key, value]) => ({
      key,
      normKey: normalizeForCompare(expandHome(key.trim(), opts.homedir, platform), platform),
      configDir: P.resolve(expandHome(value.trim(), opts.homedir, platform)),
    }));

  const matches: FolderMatch[] = [];
  for (const folder of opts.folders) {
    const normFolder = normalizeForCompare(folder, platform);
    let best: (typeof entries)[number] | undefined;
    for (const entry of entries) {
      if (isAtOrBelow(normFolder, entry.normKey, P.sep) && (!best || entry.normKey.length > best.normKey.length)) {
        best = entry;
      }
    }
    if (best) {
      matches.push({ folder, key: best.key, configDir: best.configDir });
    }
  }

  if (matches.length === 0) {
    return { kind: 'none', matches: [] };
  }

  const distinct = new Set(matches.map((m) => normalizeForCompare(m.configDir, platform)));
  if (distinct.size > 1) {
    return { kind: 'conflict', matches };
  }
  return { kind: 'match', configDir: matches[0].configDir, matches };
}
