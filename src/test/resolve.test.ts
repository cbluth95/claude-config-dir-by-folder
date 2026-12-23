import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { expandHome, normalizeForCompare, resolveConfigDir } from '../resolve';

const posixHome = '/home/me';
const winHome = 'C:\\Users\\me';

function posix(folders: string[], mapping: Record<string, unknown>) {
  return resolveConfigDir({ folders, mapping, platform: 'linux', homedir: posixHome });
}

function win(folders: string[], mapping: Record<string, unknown>) {
  return resolveConfigDir({ folders, mapping, platform: 'win32', homedir: winHome });
}

describe('resolveConfigDir', () => {
  const mapping = {
    '/home/me/repos/client-abc': '/home/me/.claude-abc',
    '/home/me/repos/client-xyz': '/home/me/.claude-xyz',
  };

  it('returns none when no workspace folder is under a mapped path', () => {
    assert.deepEqual(posix(['/home/me/personal/notes'], mapping), { kind: 'none', matches: [] });
    assert.deepEqual(posix([], mapping), { kind: 'none', matches: [] });
  });

  it('matches a folder that is exactly the key', () => {
    const res = posix(['/home/me/repos/client-abc'], mapping);
    assert.equal(res.kind, 'match');
    assert.equal(res.kind === 'match' && res.configDir, '/home/me/.claude-abc');
  });

  it('matches a folder below the key (new clone / worktree)', () => {
    const res = posix(['/home/me/repos/client-abc/new-service/.worktrees/feature'], mapping);
    assert.equal(res.kind === 'match' && res.configDir, '/home/me/.claude-abc');
  });

  it('does not treat a sibling with a shared name prefix as a match', () => {
    assert.equal(posix(['/home/me/repos/client-abcd'], mapping).kind, 'none');
  });

  it('prefers the longest matching key', () => {
    const nested = {
      '/home/me/repos': '/home/me/.claude-work',
      '/home/me/repos/client-abc': '/home/me/.claude-abc',
    };
    const inner = posix(['/home/me/repos/client-abc/app'], nested);
    assert.equal(inner.kind === 'match' && inner.configDir, '/home/me/.claude-abc');
    const outer = posix(['/home/me/repos/other'], nested);
    assert.equal(outer.kind === 'match' && outer.configDir, '/home/me/.claude-work');
  });

  it('ignores trailing separators on keys and folders', () => {
    const res = posix(['/home/me/repos/client-abc/'], { '/home/me/repos/client-abc/': '/home/me/.claude-abc/' });
    assert.equal(res.kind === 'match' && res.configDir, '/home/me/.claude-abc');
  });

  it('expands ~ and ${userHome} in keys and values', () => {
    const res = posix(['/home/me/repos/client-abc'], { '~/repos/client-abc': '${userHome}/.claude-abc' });
    assert.equal(res.kind === 'match' && res.configDir, '/home/me/.claude-abc');
  });

  it('reports a conflict when multi-root folders resolve to different dirs', () => {
    const res = posix(['/home/me/repos/client-abc/a', '/home/me/repos/client-xyz/b'], mapping);
    assert.equal(res.kind, 'conflict');
    assert.equal(res.matches.length, 2);
  });

  it('is not a conflict when multi-root folders resolve to the same dir', () => {
    const res = posix(['/home/me/repos/client-abc/a', '/home/me/repos/client-abc/b'], mapping);
    assert.equal(res.kind, 'match');
    assert.equal(res.matches.length, 2);
  });

  it('is not a conflict when one multi-root folder is unmapped', () => {
    const res = posix(['/home/me/repos/client-abc/a', '/home/me/personal/notes'], mapping);
    assert.equal(res.kind === 'match' && res.configDir, '/home/me/.claude-abc');
    assert.equal(res.matches.length, 1);
  });

  it('skips entries with non-string or empty values', () => {
    const res = posix(['/home/me/repos/client-abc'], { '/home/me/repos/client-abc': 42, '': '/x', '/home/me/repos': '  ' });
    assert.equal(res.kind, 'none');
  });

  it('matches case-insensitively with mixed separators on Windows', () => {
    const res = win(['c:/users/ME/Repos/Client-ABC/app'], { 'C:\\Users\\me\\repos\\client-abc': 'C:\\Users\\me\\.claude-abc' });
    assert.equal(res.kind === 'match' && res.configDir, 'C:\\Users\\me\\.claude-abc');
  });

  it('matches case-sensitively on POSIX', () => {
    assert.equal(posix(['/home/me/repos/Client-ABC'], mapping).kind, 'none');
  });

  it('treats a drive root key as matching everything on that drive', () => {
    const res = win(['D:\\work\\anything'], { 'D:\\': 'D:\\.claude' });
    assert.equal(res.kind === 'match' && res.configDir, 'D:\\.claude');
    assert.equal(win(['C:\\work'], { 'D:\\': 'D:\\.claude' }).kind, 'none');
  });
});

describe('helpers', () => {
  it('expandHome handles bare ~, ~/, ${userHome} and leaves others alone', () => {
    assert.equal(expandHome('~', posixHome, 'linux'), posixHome);
    assert.equal(expandHome('~/x', posixHome, 'linux'), '/home/me/x');
    assert.equal(expandHome('${userHome}/x', posixHome, 'linux'), '/home/me/x');
    assert.equal(expandHome('/opt/x', posixHome, 'linux'), '/opt/x');
    assert.equal(expandHome('~\\x', winHome, 'win32'), 'C:\\Users\\me\\x');
  });

  it('normalizeForCompare strips trailing separators but keeps roots', () => {
    assert.equal(normalizeForCompare('/a/b/', 'linux'), '/a/b');
    assert.equal(normalizeForCompare('/', 'linux'), '/');
    assert.equal(normalizeForCompare('C:\\', 'win32'), 'c:\\');
    assert.equal(normalizeForCompare('C:/A/B/', 'win32'), 'c:\\a\\b');
  });
});
