const fs = require('node:fs');
const path = require('node:path');
const lockMessage = '当前时间线内容被其他协作电脑锁定，达芬奇拒绝写入。请让占用者释放编辑权限，再点击导入；视频或音频结果已保留，无需重新生成。';
function defaultLogPaths() {
  return [process.env.APPDATA, process.env.PROGRAMDATA || process.env.ProgramData]
    .filter(Boolean).map(root => path.join(root, 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'logs', 'davinci_resolve.log'));
}
// SDK write methods can return true even when collaboration rejects the edit.
// Inspect only new bytes in the same log file, never historical lock warnings.
function captureWriteLog(paths = defaultLogPaths()) {
  return paths.flatMap(file => {
    try { const s = fs.statSync(file); return s.isFile() ? [{file, offset:s.size, ino:s.ino, dev:s.dev, birth:s.birthtimeMs}] : []; }
    catch { return []; }
  });
}
function writeRejection(cursor) {
  for (const before of cursor) {
    let fd;
    try {
      fd = fs.openSync(before.file, 'r');
      const s = fs.fstatSync(fd);
      // Rotation/truncation has no trustworthy cursor; retain the fallback.
      if (s.ino !== before.ino || s.dev !== before.dev || s.birthtimeMs !== before.birth || s.size <= before.offset) continue;
      const start = Math.max(before.offset, s.size - 65536), buffer = Buffer.alloc(s.size - start);
      const length = fs.readSync(fd, buffer, 0, buffer.length, start);
      if (/Action [^\r\n]*failed: *Items are locked by other machine/i.test(buffer.toString('utf8', 0, length))) return lockMessage;
    } catch { /* Local diagnostics are optional; never block import on log access. */ }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
}
function writeError(cursor, fallback) { return new Error(writeRejection(cursor) || fallback); }
module.exports = {captureWriteLog, writeRejection, writeError};
