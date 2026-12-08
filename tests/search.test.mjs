import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'osu-test-'));
const bundle = join(tmp, 'search.mjs');
esbuild.buildSync({
  entryPoints: [join(root, 'src', 'search.ts')],
  outfile: bundle, bundle: true, platform: 'node', format: 'esm', target: 'es2022',
});
globalThis.songloft = { storage: { get: async () => '', set: async () => {}, delete: async () => {} } };
const mod = await import(pathToFileURL(bundle).href);
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const setHtml = (arr) => `<html><script id="json-beatmapset">${JSON.stringify(arr[0] || {})}</script>
<script>"beatmapsets":${JSON.stringify(arr)}</script></html>`;
const rawSet = (id) => ({
  id, title: '曲名', artist: '歌手', creator: '作者', status: 'ranked', bpm: 180,
  covers: { cover: 'https://assets.ppy.sh/c.jpg' },
  beatmaps: [{ id: id * 10, version: 'Insane', difficulty_rating: 5, mode: 'osu', total_length: 120, status: 'ranked' }],
  nsfw: false,
});

function mockFetch(html, urlCapture = []) {
  return async (url) => {
    urlCapture.push(String(url));
    return { ok: true, status: 200, text: async () => html, url: String(url) };
  };
}

test('parseSetId：谱面集链接、beatmap 短链、纯 ID 与非法输入', () => {
  assert.equal(mod.parseSetId('https://osu.ppy.sh/beatmapsets/123'), 123);
  assert.equal(mod.parseSetId('https://osu.ppy.sh/b/456'), 456);
  assert.equal(mod.parseSetId('789'), 789);
  assert.equal(mod.parseSetId('abc'), null);
});

test('/b/ 短链解析为所属谱面集 ID，而非 beatmap 自身 ID', async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return { ok: true, status: 200, url: 'https://osu.ppy.sh/beatmapsets/999', text: async () => '' };
  };
  const r = await mod.extractFromUrl('https://osu.ppy.sh/b/456');
  assert.equal(r.id, 999, '应返回 beatmap 所属谱面集 ID');
  assert.match(urls[0], /\/b\/456/);
});

test('搜索结果解析：过滤 NSFW、补时长与封面、读取 total', async () => {
  const good = rawSet(11), bad = { ...rawSet(12), nsfw: true };
  globalThis.fetch = mockFetch(`<html><script>"beatmapsets":${JSON.stringify([good, bad])}</script>"total":77</html>`);
  const r = await mod.searchBeatmaps('test', 2);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].id, 11);
  assert.equal(r.items[0].duration, 120);
  assert.equal(r.items[0].cover, good.covers.cover);
  assert.equal(r.total, 77);
  assert.equal(r.page, 2);
});

test('HTML 字符串里的方括号不破坏 JSON 截取', async () => {
  const s = { ...rawSet(21), title: '含有 ] 的曲名', tags: 'a[1]b \\" quoted' };
  globalThis.fetch = mockFetch(`<script>"beatmapsets":${JSON.stringify([s])}</script>`);
  const r = await mod.searchBeatmaps('x');
  assert.equal(r.items[0].title, '含有 ] 的曲名');
});

test('页面结构变化或请求失败时抛出明确错误', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 403, text: async () => '' });
  await assert.rejects(() => mod.searchBeatmaps('x'), /HTTP 403/);
  globalThis.fetch = mockFetch('<html>no data</html>');
  await assert.rejects(() => mod.searchBeatmaps('x'), /页面结构可能已变化/);
});
