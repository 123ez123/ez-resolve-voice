#!/bin/bash
set -euo pipefail
ez_root="$(cd "$(dirname "$0")/.." && pwd)"
ez_target="${1:?请指定 mac-arm64、mac-x64 或 win-x64}"
ez_source="$ez_root/build/vendor/clean/ffmpeg-9.0.2"
ez_build="$ez_root/build/$ez_target"
mkdir -p "$ez_build"
cd "$ez_build"
ez_flags=(--disable-autodetect --disable-everything --disable-doc --disable-debug --disable-network --disable-avdevice --disable-swscale --enable-ffmpeg --enable-ffprobe --enable-protocol=file,pipe --enable-demuxer=wav,mp3,mov,aiff,flac,ogg,matroska --enable-decoder=pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f64le,pcm_u8,pcm_alaw,pcm_mulaw,mp3,mp3float,aac,alac,flac,vorbis,opus --enable-parser=aac,flac,mpegaudio,opus,vorbis --enable-muxer=wav --enable-encoder=pcm_s16le --enable-filter=atempo,apad,atrim,asetpts,aresample,aformat,anull,anullsrc,sine --enable-avfilter --enable-swresample --disable-videotoolbox --disable-audiotoolbox)
case "$ez_target" in
mac-arm64) ez_flags+=(--arch=aarch64 --cc='clang -arch arm64 -mmacosx-version-min=12.0' --extra-ldflags='-mmacosx-version-min=12.0');;
mac-x64) ez_flags+=(--enable-cross-compile --target-os=darwin --arch=x86_64 --disable-x86asm --cc='clang -arch x86_64 -mmacosx-version-min=12.0' --extra-ldflags='-mmacosx-version-min=12.0');;
win-x64) ez_flags+=(--enable-cross-compile --target-os=mingw32 --arch=x86_64 --cross-prefix=x86_64-w64-mingw32- --disable-x86asm --extra-ldflags=-static);;
*) echo '未知目标';exit 1;;
esac
"$ez_source/configure" "${ez_flags[@]}" > configure.log 2>&1
make -j4 > make.log 2>&1
echo "$ez_target 声音组件编译完成"
