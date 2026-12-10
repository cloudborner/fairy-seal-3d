# 实现说明：二阶段实时过场 + 新手教程（2026-12-10）

对应设计文档：`docs/PHASE2_CUTSCENE.md`、`docs/TUTORIAL.md`。台词原文未改动。改动前的原文件备份在 `docs/_backup_before_p2/`。

## 新增 / 修改文件
- 新增 `phase2_cutscene.js`：程序化 YouKai 二阶段本体、镜头表、表演时间轴、粒子、过场后处理 pass、计时器顺延、跳过。
- 新增 `tutorial.js`：6 步教程状态机、双模式判定、卡关提示与降级、描红导轨、摄像头兜底。
- `game3d.js`：接入两个模块；开局流程改为 漫画开场（占位）→ 教程 → 正式开始；QTE 门控改为 `qteGateOpen()`；新增 `playScriptVoice()`。
- `index.html` / `style.css`：教程面板、过场黑边 / 字幕 / 跳过键、设置里的「重玩新手教程」。
- `audio.js`：新增合成音效 `playOverloadRoar()`（代替文档里的 `sfx_p2_overload_roar.mp3`，不需要音频文件）。
- `package.json` 打包清单、`tools/checks/check_all.mjs` 语法检查清单加入两个新模块。
- `generate_fixed_voices.py`：加入过场 6 条 + 教程 12 条台词。

## 与设计文档不一致的地方（实现时按真实代码核对后的取舍）
1. 教程期间 `game.state` 保持 `"playing"`，用 `game.tutorial` 标记隔离刷怪、波次推进、AI 请求、失败结算。这样所有战斗输入和技能无需逐处放宽状态判断。
2. QTE 仍严格限定 YouKai Boss 战，唯一例外是教程第 6 步（`qteGateOpen()`），检查脚本 C11 的不变量保持成立。
3. 90% 护盾在过场结束（或跳过）时才真正生效，`decryptAt = now + 1.6`；17.5s 起只是护盾穹壳的视觉生长。破译语音仍由战斗循环在破译时刻播放，不在过场末尾重复。
4. 触发时不把 Boss 血量抬回 50%（避免变相回血），只保证 ≥ 1。
5. 护盾爆开冲击从 17.5s 挪到 18.1s，与 Boss 压前落定同步。
6. 语音保护：每个镜头边界若上一句还没说完，时间轴会定格等待（每处最多 5s，镜头缓慢推近不死停）。按现有 6 句台词的长度，过场实际约 35–42 秒，超出设计的 15–30 秒。若要压回 22 秒，需要把每句缩到约 20 字以内。
7. 教程手势示意用文字图标（☝ ✌ 🖐 🤏），没有新增 `assets/svg/tut_hand_*.svg`。
8. 教程第 6 步：`deploy_gravity_well` 的时长上限是 6.5s，教程里手动延长到完成 QTE 为止，引力球消失会在 1.2s 后重投。
9. 语音文件路径在运行时拼接；文件不存在时依次回退到实时 TTS（已配置音色时）和按字数估算时长的静默推进，不会卡住流程。
10. 漫画开场目前是占位函数 `runPrologueComic()`，出图完成后在这里接入；尚未写入 `fairy3d_prologue_done`。
11. `youkaiBossCanvas` 由 512 提高到 1024，二阶段瞳孔特写（FOV 26）不再发糊。

## 调试
- 重玩教程：设置 →「重玩新手教程」，或清除 localStorage 的 `fairy3d_tutorial_done`。
- 快速看过场：第 1 波按 `B` 召出 YouKai，打到半血即触发；或设置 →「直接体验 YouKai Boss 战」。
- 控制台：`__FAIRY_3D__.phase2Cutscene`、`__FAIRY_3D__.tutorial`。
