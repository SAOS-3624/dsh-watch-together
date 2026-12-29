/**
 * widget-spawn-fallback.test.mjs — 解释器不存在时 spawn 给的是 pid 为空的 ChildProcess
 * （错误异步 emit），不能当成开窗成功返回，也不该往 pid 文件写空串。
 * 以前第一个候选（Windows 上常是 pythonw.exe）缺失就直接返回 ok:true，
 * 后面的 python.exe 永远轮不到。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openFloatingWindow } from '../src/floating-window.js';

test('openFloatingWindow：所有解释器都起不来时返回失败，而不是 ok:true', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'widget-spawn-'));
  const emptyBin = join(dir, 'empty-bin');
  await mkdir(emptyBin);
  const prev = {
    DSH_HOME: process.env.DSH_HOME,
    DSH_FLOAT_PYTHON: process.env.DSH_FLOAT_PYTHON,
    PATH: process.env.PATH,
    DSH_WATCH_NO_WIDGET: process.env.DSH_WATCH_NO_WIDGET,
  };
  process.env.DSH_HOME = dir;
  process.env.DSH_FLOAT_PYTHON = join(dir, 'definitely-not-python');
  process.env.PATH = emptyBin;
  delete process.env.DSH_WATCH_NO_WIDGET;
  try {
    const r = openFloatingWindow({ force: true });
    assert.equal(r.ok, false, `PID 都没拿到不能报成功：${JSON.stringify(r)}`);
    assert.match(String(r.reason ?? ''), /could not be started|ENOENT/i);
    // 等失败子进程的异步 error 事件散掉，免得泄漏到下一个用例
    await new Promise((res) => setImmediate(res));
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
