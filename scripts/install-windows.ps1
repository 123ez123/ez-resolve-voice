$ErrorActionPreference = 'Stop'
$ezRoot = Split-Path -Parent $PSScriptRoot
$ezNode = Join-Path $ezRoot 'runtime\node.exe'
if (-not (Test-Path $ezNode)) { throw '安装包缺少 Node 运行组件，请完整解压后重试。' }
& $ezNode (Join-Path $PSScriptRoot 'install.cjs')
if ($LASTEXITCODE -ne 0) { throw '安装失败，请检查窗口中的原因。' }
