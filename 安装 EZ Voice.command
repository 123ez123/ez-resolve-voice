#!/bin/bash
set -euo pipefail
ez_root="$(cd "$(dirname "$0")" && pwd)"
trap 'echo "安装未完成，请查看上方原因。"; read -r -p "按回车关闭…" _' ERR
ez_node="$ez_root/runtime/node"
if [ ! -x "$ez_node" ]; then
  echo '安装包缺少运行组件，请完整解压后重新打开。'
  read -r -p '按回车关闭…' _
  exit 1
fi
echo '正在安装 EZ Voice…'
if [ -w '/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins' ]; then
  "$ez_node" "$ez_root/scripts/install.cjs"
else
  echo 'macOS 需要管理员权限才能安装到达芬奇目录。请输入系统密码：'
  sudo "$ez_node" "$ez_root/scripts/install.cjs"
fi
echo '完成。启动入口：达芬奇 > 工作区 > 脚本 > EZ Voice'
if [[ -t 0 ]]; then read -r -p '按回车关闭…' _ || true; fi
