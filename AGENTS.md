# AGENTS.md

## Verification Rules

- 不要进行真机验证：不要连接 Android 设备、启动 HBuilderX 真机运行，也不要向设备发送输入或读取设备数据。
- 代码改动只通过静态检查、逻辑审查和本地构建验证，例如运行 `.\tools\build.ps1`。
