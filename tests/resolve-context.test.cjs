const {test} = require('node:test');
const assert = require('node:assert/strict');
const {ResolveBridge} = require('../lib/resolve.cjs');

function context(version, product = 'DaVinci Resolve Studio', timeline = {}) {
  const project = {GetCurrentTimeline: () => timeline};
  const manager = {GetCurrentProject: () => project};
  const resolve = {
    GetProductName: () => product,
    GetVersion: () => version,
    GetProjectManager: () => manager
  };
  return ResolveBridge.prototype.context.call({resolve});
}

test('Studio 20.3.2 可以读取时间线，后续次版本与主版本也可读取', async () => {
  const timeline = {};
  for (const version of [[20, 3, 2, 9, ''], [20, 4, 0], [21, 0, 0]]) {
    assert.equal((await context(version, undefined, timeline)).timeline, timeline);
  }
});

test('早期版本、无法识别的版本和免费版仍提示宿主要求', async () => {
  for (const version of [[19, 9, 9], [20, 2, 9], [20, 3, 1], [], null]) {
    await assert.rejects(context(version), /Studio 20\.3\.2/);
  }
  await assert.rejects(context([21, 2, 0], 'DaVinci Resolve'), /Studio 20\.3\.2/);
});

test('兼容的宿主未打开时间线时提示打开时间线', async () => {
  await assert.rejects(context([20, 3, 2], undefined, null), /请打开一个时间线/);
});
