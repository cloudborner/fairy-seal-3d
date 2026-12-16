# FAIRY 结印防线 · 3D 次元裂隙 (FAIRY Seal 3D)

基于 Three.js + MediaPipe Hands + 双通道 DeepSeek AI + 豆包 TTS 的 3D 纵深体感结印防线游戏。

[GitHub 源码](https://github.com/cloudborner/fairy-seal-3d) · [Gitee 源码](https://gitee.com/Acloudborn/fairy-seal-3d) · [Windows x64 便携版](https://github.com/cloudborner/fairy-seal-3d/releases/tag/v1.0.0)

## 开源许可

本项目的原创程序代码采用 [GNU Affero General Public License v3.0](LICENSE)（`AGPL-3.0-only`）。第三方库、模型、音乐、语音及美术素材按各自的许可或授权使用。

Windows 便携版可从对应源码构建。请在 Windows x64 上安装 Node.js，检出所需版本后运行 `npm ci` 和 `npm run dist:win`。

| GitHub v1.0.0 附件 | 对应源码 |
| --- | --- |
| `FAIRY_Seal_3D_Portable_1.0.0_Night.exe` | [97cebaa](https://github.com/cloudborner/fairy-seal-3d/tree/97cebaae6491e6f95673efd8ca87bd3d6237716b) |
| `FAIRY_Seal_3D_Portable_1.0.0.exe` | [v1.0.0](https://github.com/cloudborner/fairy-seal-3d/tree/v1.0.0) |

## 核心玩法
- **双输入模式**：纯手势（`☝` 单指普攻、`✌` 双指凌空画 `V / Z / W`、`🖐` 五指护盾、`🤏` 满 SP 捏指拉裂隙，支持左手模式）与纯鼠标模式随时切换。
- **双 AI 实时对抗**：蓝方 Fairy 提供引力做球、Boss 战协同 QTE 与浮游炮点杀；红方导演分析玩家出招并调配 6 轮攻势（第 3 轮 OVERLORD、第 6 轮 YouKai 终极战）。
- **战斗音乐与过场**　普通波次和第二关首领战连续播放同一歌单，进入 YouKai 决战时切换专属战斗曲。按 `Esc` 可在系统设置中调节音量。
- **全屏项目展演页**：内置 `showcase.html`，含 10 幕投影大字演示、官方宣传片与实时 AI 双瞳交互。

## 快速启动
1. 确保已安装 Python 3.10+（无需填入 API Key 亦可离线游玩本地战术引擎与预合成语音）。
2. 启动游戏：双击 `启动_3D结印防线.bat`，或运行 `python server.py 8765 --open`。
3. 启动展演页：双击 `启动_全屏项目展示.bat`（后台无黑框静默启动）。

## 纯游戏 Electron 桌面版
- 打包自动排除宣传片视频、展演页、`.env` 与 Python 运行时，内置 Node 本地服务实现双击即玩。
- 本地构建：`npm install` 后运行 `npm run dist:win`（产物位于 `dist_electron/FAIRY_Seal_3D_Portable_1.0.0.exe`）。

## 自动化验证
- 运行全量契约与不变量检查：`npm run check`
