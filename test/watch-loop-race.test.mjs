/**
 * watch-loop-race.test.mjs — 换源重启时，旧片在飞的 asynchronous build/transcribe
 * 醒过来不能改写新片的状态（旧 finally 不能把新片的 building 清空、旧结果不能记进新片）。
 */
process.env.DSH_WATCH_BRIDGE = '0';
process.env.DSH_WATCH_REQUIRE_LINES = '0';

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loopStatus, startWatchLoop, stopWatchLoop } from '../src/watch-loop.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('换源重启：旧片在飞的建图完成不会清掉新片正在建的 building', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'loop-race-'));
  const prev = process.env.DSH_VIDEO_CACHE_DIR;
  process.env.DSH_VIDEO_CACHE_DIR = dir;
  stopWatchLoop('init');
  try {
    const ticks = [];
    const calls = [];
    const dA = deferred();
    const dB = deferred();
    const now = () => 1_000_000;
    const depsFor = (tag, d) => ({
      now,
      ticker: ({ tick }) => { ticks.push(tick); return { dispose() {} }; },
      probeEveryMs: 0,
      loadLatency: async () => ({ ms: 0, samples: 5 }),
      readBrowser: async () => ({
        pos: 10, dur: 600, paused: false, title: tag,
        url: `https://www.bilibili.com/video/BV1${tag}`,
      }),
      build: async (from) => { calls.push(`${tag}:${from}`); return d.promise; },
    });
    const boot = (tag, d) => startWatchLoop({
      ctx: {}, sessionId: 's-race', input: `https://www.bilibili.com/video/BV1${tag}`,
      segments: [{ from: 0, to: 120 }], browserPort: 1, segment: 120, ramp: [], depth: 2,
      deps: depsFor(tag, d), log: () => {},
    });

    boot('A', dA);
    await ticks[0]();
    assert.equal(loopStatus().build.inflight, 0);
    assert.ok(calls.includes('A:0'), `A 应已开始建第 0 段，实得 ${calls.join(',')}`);

    boot('B', dB);
    await ticks[1]();
    assert.equal(loopStatus().build.inflight, 0, 'B 应开始建第 0 段');
    assert.ok(calls.includes('B:0'), `B 应已开始建第 0 段，实得 ${calls.join(',')}`);

    dA.resolve();                       // 旧片的建图现在才完成
    await new Promise((r) => setImmediate(r));

    assert.equal(loopStatus().build.inflight, 0, 'B 还在建，不能被 A 的旧 finally/build 回调清掉');
  } finally {
    stopWatchLoop('cleanup');
    if (prev === undefined) delete process.env.DSH_VIDEO_CACHE_DIR;
    else process.env.DSH_VIDEO_CACHE_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
});
