/**
 * handler-loop.test.mjs — handler 只在“真的该继续陪看”时起钟。
 * `runWatchPass` 的 pass() 总带着 cursor；如果只看 cursor，
 * 建图失败（ok:false）、等待被关窗（stopped）、换片/暂停之后都会把循环又拉起来。
 */
process.env.DSH_WATCH_BRIDGE = '0';
process.env.DSH_WATCH_REQUIRE_LINES = '0';
process.env.DSH_WATCH_NO_CHAT = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { execute } from '../src/handler.js';
import { loopStatus, stopWatchLoop } from '../src/watch-loop.js';
import { resetPorts } from '../src/runtime-ports.js';

function stubInterfaces({ segment, windowAlive = () => true } = {}) {
  const tts = {
    subscribe: () => () => {},
    due: () => 0,
    scheduled: () => 0,
    spoken: () => 0,
    skipped: () => 0,
    subscribers: () => 0,
    last: () => null,
    attachConfigured: null,
    detachConfigured: null,
    attached: () => [],
    configured: () => '',
  };
  const window = {
    open: () => ({ ok: true, python: 'py', script: 'w.py' }),
    alive: () => windowAlive(),
    hide: () => ({ ok: true }),
    show: () => ({ ok: true }),
    danmaku: () => ({ ok: true }),
  };
  return {
    tts,
    window,
    recognition: {
      segment: segment ?? (async () => ({ sheets: [{ png: Buffer.from('x'), cells: [] }] })),
      manifest: () => 'm',
    },
    chat: {},
  };
}

async function withEnv(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'handler-loop-'));
  const prev = {
    cache: process.env.DSH_VIDEO_CACHE_DIR,
    home: process.env.DSH_HOME,
  };
  process.env.DSH_VIDEO_CACHE_DIR = dir;
  process.env.DSH_HOME = dir;
  stopWatchLoop('test-init');
  try {
    return await fn(dir);
  } finally {
    stopWatchLoop('test-cleanup');
    resetPorts();
    if (prev.cache === undefined) delete process.env.DSH_VIDEO_CACHE_DIR; else process.env.DSH_VIDEO_CACHE_DIR = prev.cache;
    if (prev.home === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev.home;
    await rm(dir, { recursive: true, force: true });
  }
}

test('handler：建图失败（ok:false）之后不许再起循环', async () => {
  await withEnv(async () => {
    const r = await execute(
      { attachments: { saveImage: async () => 'img' } },
      { input: 'a.mp4', cursor: 110, segment: 120, lead: 15 },
      {
        sessionId: 's-build-fail',
        cache: new Map(),
        interfaces: stubInterfaces({
          segment: async () => { throw new Error('boom'); },
        }),
      },
    );
    assert.match(r.text, /could not build/);
    assert.equal(loopStatus().active, false, '失败结果不该把钟拉起来');
  });
});

test('handler：等待期间关窗返回 stopped 之后不许再起循环', async () => {
  await withEnv(async () => {
    let alive = true;
    setTimeout(() => { alive = false; }, 150);
    const r = await execute(
      { attachments: { saveImage: async () => 'img' } },
      { input: 'a.mp4', wait: true, maxWaitSec: 5, cursor: 99, segment: 120, lead: 15 },
      {
        sessionId: 's-stopped',
        cache: new Map(),
        interfaces: stubInterfaces({ windowAlive: () => alive }),
      },
    );
    assert.match(r.text, /\[stopped\]/);
    assert.equal(loopStatus().active, false, '关窗停掉之后不该又被 handler 起钟');
  });
});
