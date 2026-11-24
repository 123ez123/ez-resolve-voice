const path = require('node:path');

// 测试使用与本机安装包相同的音频组件。
const suffix = process.platform === 'win32' ? '.exe' : '';
const runtime = path.resolve(__dirname, '../runtime');
module.exports = {
  ffmpeg: path.join(runtime, 'ffmpeg' + suffix),
  ffprobe: path.join(runtime, 'ffprobe' + suffix)
};
