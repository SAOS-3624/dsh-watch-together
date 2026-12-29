/**
 * watch-wait-fixes.test.mjs — 阻塞等待里的三处回归：
 *   ① 读不到浏览器位置时的兜底外推必须按真实经过时间线性推进（不能平方加速提前交付）
 *   ② 等待循环必须和入口用同一份提前量（lead + 本机标定 aheadSeconds）
 *   ③ waitForVideo 的等待必须能被打断（宿主取消 signal）
 */
process.env.DSH_WATCH_REQUIRE_LINES = '0';
process.env.DSH_WATCH_BRIDGE = '0';

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runWatchPass } from '../src/watch-run.js';

const baseDeps = (extra = {}) => ({
  cache: new Map(),
  saveImage: async ({ data }) => data,
  runStoryboard: async () => ({ sheets: [{ png: Buffer.from('x'), cells: [] }] }),
  formatManifest: () => 'm',
  probeBrowserState: async () => ({ state: 'unconfigured', port: null }),
  ...extra,
});

async function withCache(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'wait-fix-'));
  const prev = process.env.DSH_VIDEO_CACHE_DIR;
  process.env.DSH_VIDEO_CACHE_DIR = dir;
  try {
    return await fn(dir);
  } finally {
    if (prev === undefined) delete process.env.DSH_VIDEO_CACHE_DIR;
    else process.env.DSH_VIDEO_CACHE_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

test('wait：读不到位置时兜底按墙钟线性走，不会平方加速提前交付', async () => {
  await withCache(async () => {
    const t0 = Date.now();
    const r = await runWatchPass(
      { input: 'a.mp4', wait: true, cursor: 99, maxWaitSec: 5, segment: 120, lead: 15 },
      // browserPort 省略 → 不会读 CDP；桥关掉 → 始终读不到
      baseDeps({ readBrowser: async () => null }),
    );
    const sec = (Date.now() - t0) / 1000;
    assert.equal(r.speaking, false, `5 秒线性外推只到 ~104s，不该提前交付（实得 ${JSON.stringify({ speaking: r.speaking, text: r.text?.slice(0, 80) })}）`);
    assert.match(r.text, /not yet/);
    assert.ok(sec >= 4 && sec < 9, `应等满 5 秒封顶，实得 ${sec}s`);
  });
});

test('wait：等待循环沿用 lead + 标定提前量（不能退回裸 lead）', async () => {
  await withCache(async (dir) => {
    // 标定 10 秒：lead 15 + 10 = 25 → 段末前 25s（95s）就该交付
    writeFileSync(join(dir, 'latency.json'), JSON.stringify({ ms: 10_000, samples: 5, at: Date.now() }), 'utf8');
    const r = await runWatchPass(
      { input: 'a.mp4', wait: true, cursor: 90, maxWaitSec: 5, segment: 120, lead: 15 },
      baseDeps({
        browserPort: 1,
        readBrowser: async () => ({ pos: 96, dur: 600, paused: false, url: 'file:///a.mp4' }),
      }),
    );
    assert.equal(r.speaking, true, '96s 已经进入 120-25=95s 的交付点，应立即交付而不是等到封顶');
    assert.equal(r.images.length, 1);
  });
});

test('waitForVideo：宿主取消 signal 能立刻结束等待', async () => {
  await withCache(async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 200);
    const t0 = Date.now();
    const r = await runWatchPass(
      { waitForVideo: true, maxWaitSec: 5 },
      baseDeps({ readBrowser: async () => null, signal: ac.signal }),
    );
    const sec = (Date.now() - t0) / 1000;
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'stopped');
    assert.match(r.text, /stopped/);
    assert.ok(sec < 3, `取消后不应继续等满封顶，实得 ${sec}s`);
  });
});
