param([string]$HBuilderX='D:\dev_tools\HBuilderX')
$ErrorActionPreference='Stop'
$env:UNI_INPUT_DIR=Split-Path $PSScriptRoot
$env:UNI_OUTPUT_DIR=Join-Path $env:UNI_INPUT_DIR 'unpackage\dist\build\app-android'
$env:UNI_HBUILDERX_PLUGINS=Join-Path $HBuilderX 'plugins'
$env:UNI_APP_X_VAPOR='true'
$env:UNI_APP_X='true'
$env:UNI_APP_STYLE_ISOLATION_VERSION='2'
$cli=Join-Path $env:UNI_HBUILDERX_PLUGINS 'uniapp-cli-vite'
$env:NODE_PATH=Join-Path $cli 'node_modules'
Push-Location $cli
try {
  node '.\node_modules\@dcloudio\vite-plugin-uni\bin\uni.js' build -p app-android
  if ($LASTEXITCODE -ne 0) { throw "Build failed ($LASTEXITCODE)" }
} finally { Pop-Location }
