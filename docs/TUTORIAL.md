# 《FAIRY 结印防线 · 3D》新手教程实现规范（`docs/TUTORIAL.md`）

> **本文档供下游研发 Agent 直接编码实现**：全部数值、DOM ID、函数名、状态钩子均已固定，不得擅自更改判定条件；新增元素均已标明`（新增）`。

---

## 一、全局接入与完成持久化

### 1.1 开局串联逻辑
- 标题页点击 `#btn-start-gesture` 或 `#btn-start-mouse` 时：
  1. 调用 `setControlMode(mode, false)`，检查 `ui.chkLeftHand` 与 `ui.startVoiceChk`（立即同步 `setLeftHandMode(...)` 与 `toggleVoiceControl(...)`）。
  2. 检查 `localStorage.getItem("fairy3d_prologue_done") === "1"`：
     - **否（首次开局）**：先进入漫画开场（`game.state = "prologue"`），开场自然播完或玩家点击跳过/`Esc` 跳过后，写入 `localStorage.setItem("fairy3d_prologue_done", "1")`，随后检查教程标记。
     - **是**：跳过漫画开场，直接检查教程标记。
  3. 检查 `localStorage.getItem("fairy3d_tutorial_done") === "1"`：
     - **否**：进入新手教程（`startTutorial()`，下文状态机）。
     - **是**：直接调用 `resetGame(true)` 进入 Wave 1。
- **跳过开场 ≠ 跳过教程**：无论漫画开场是播完还是被跳过，只要 `fairy3d_tutorial_done !== "1"`，一律照常进入教程。
- **绕过开场与教程的快捷入口**：键盘 `R`、`#btn-restart`（失败重开）、`#btn-end-replay`（结局重玩）全部直接调用 `resetGame(true)`，绝不触发开场或教程。
- **设置内重玩教程入口**：在 `index.html` 的 `#screen-settings .settings-actions` 中位于 `#btn-set-youkai` 左侧新增按钮 `#btn-set-tutorial`（新增，文案：`重玩新手教程`）。点击后关闭设置弹窗，清除当前战场并调用 `startTutorial(true)`（`replayFromSettings = true`；重玩中途点击跳过或完成都会回到 `resetGame(true)`）。

### 1.2 `fairy_battle_start.mp3` 衔接规则
- `game` 状态对象新增布尔字段 `skipNextStartVoice: false`（新增）。
- **正常完成教程全部 6 步**后进入 `resetGame(true)` 前，置 `game.skipNextStartVoice = true`，使 `resetGame(true)` 跳过延迟播放 `fairy_battle_start.mp3`（避免玩家刚听完教学又听一遍操作口令）。
- **玩家中途跳过教程**，或按 `R` / `#btn-restart` / `#btn-end-replay` / 非首次直接开局时，`game.skipNextStartVoice` 为 `false`，照常在 `380ms` 后播放 `fairy_battle_start.mp3`。

### 1.3 与正式战斗严格隔离规则
当 `game.state === "tutorial"` 时：
1. **关闭波次刷怪与推进**：主循环跳过 `advanceWaveWithDirector()` 与 `WAVE_QUOTAS` 自动刷怪，仅在每步切换时由教程脚本显式调用 `spawnEnemy(kind, customPos)`（可传入教学特化 `hp` 覆盖）。
2. **禁止 AI 网络请求**：不触发自动巡检 `requestAgentDecision("auto", "")`，禁用 `#agent-panel` 快捷发令，隐藏 `#duel-banner`、`#boss-bar-wrap`。
3. **锁血与禁结算**：敌方攻击仍可触发 `#card-O` 护盾减伤特效用于第 4 步演示，但 `game.hp` 在教程内下限锁死 `>= 25`，绝对禁止进入 `"gameover"` 状态；`game.score` 教程内显示为 `TUTORIAL`，不计入连胜/连败 `localStorage`。
4. **退出清理**：退出（完成或跳过）时调用 `stopBattleVoice()`、清除所有教学定时器与教程 DOM 显隐、移除 `#air-canvas-deck` 等高亮框类 `.tut-highlight`（新增），然后统一执行 `resetGame(true)` 保证 100% 干净。

### 1.4 摄像头异常与左手模式兼容
- **手势模式异常兜底**：点击 `#btn-start-gesture` 进入教程时触发 `startWebcam()`。若用户拒绝摄像头权限（`camActive === false`）或进入教程第 1 步后持续 `5.0s` 检测到 `game.handState === HAND_STATE.NONE`，教学卡片底部的 `#btn-tut-to-mouse`（新增，文案：`未识别到手部？切为纯鼠标完成教学`）从隐藏转为可见，点击后调用 `setControlMode("mouse", true)` 并**留在当前教学步骤不重置进度**。
- **左手模式镜像**：若 `game.leftHandMode === true`，教程步骤中引导用户看向 `AIR CANVAS` 时自动高亮左侧镜像位（通过 `document.body.classList.contains("left-hand")` 判断提示箭头方向；`#tut-panel` 锚定在屏幕水平居中顶部下方，不遮挡左/右两侧的 `AIR CANVAS`）。

---

## 二、教程状态机

```text
[EXIT_PROLOGUE / BTN_SET_TUTORIAL]
   │
   ▼
TUT_INTRO (停留 2.6s，可点击/任意确认提前进 Step 1；#btn-tut-skip 与 Esc 全程生效)
   │ 2.6s 到期 / 点击面板继续
   ▼
TUT_STEP_1 (单指/鼠标划切普攻) ──完成──▶ TUT_STEP_2 (V 寒冰控制与碎甲)
   ──完成──▶ TUT_STEP_3 (W 连锁雷暴 + Z 赤金火球)
   ──完成──▶ TUT_STEP_4 (五指张开 / 画 O 护盾挡伤)
   ──完成──▶ TUT_STEP_5 (满 100% SP 捏指/右键裂隙大招)
   ──完成──▶ TUT_STEP_6 (Fairy 引力聚怪 + QTE 协同线热身)
   │
   ├── 任意时刻点击 #btn-tut-skip 或按 Esc ──▶ TUT_ABORT ──▶ 写入 fairy3d_tutorial_done="1" ──▶ resetGame(true)
   │
   ▼ 第 6 步完成（停顿 1.5s 播祝贺反馈）
TUT_COMPLETE ──▶ 写入 fairy3d_tutorial_done="1" + skipNextStartVoice=true ──▶ resetGame(true)
```

| 状态名 | 进入条件 | 退出条件 | 超时处理 | 跳过路径 |
|---|---|---|---|---|
| `TUT_INTRO` | `startTutorial()` 调用 | `2.6s` 自动推进或点击 `#tut-next-btn` | `2.6s` 自动进入 `TUT_STEP_1` | `skipTutorial()` → `resetGame(true)` |
| `TUT_STEP_1`~`6` | 上一步满足完成判定 | `tut.stepDone === true` 且停顿 `1.1s` 展示完成特效 | 单步 `12.0s` 无进展显示降级卡顿提示；`24.0s` 触发柔和辅助（详情见下表） | `skipTutorial()` → 清理并 `resetGame(true)` |
| `TUT_COMPLETE` | 第 6 步停顿 `1.1s` 后 | 播完祝贺提示 `1.6s` | 自动进入 `resetGame(true)` | `skipTutorial()` 同样立即 `resetGame(true)` |

---

## 三、分步详细教学设计（全 6 步）

| 步骤 | 教学目标 | 场景布置（真实 `spawnEnemy` 参数与资源） | 手势模式操作与完成判定 | 鼠标模式操作与完成判定 | 失败/卡住提示与自动辅助 | 完成反馈 | 台词编号 |
|---|---|---|---|---|---|---|---|
| **Step 1** | **基础攻击与手势隔离** | 生成 2 只 `"glitch"`：`(-2.6, 1.55, -8.5)` 与 `(2.6, 1.55, -8.5)`；`hp = 24`、`speed = 0.25`、不主动攻击核心。`game.mp = 100, game.sp = 0`。 | **操作**：仅伸出 **☝ 食指（`HAND_STATE.ATTACK`）** 来回划过 2 只故障蜂。<br>**判定**：在 `handleGestureUpdate` / 主循环剑光命中中记录 `tut.stepKills >= 2`（允许 `0.55s` 攻击间隔）。 | **操作**：**不按任何鼠标键**，快速移动鼠标（`speed > 75`）划过 2 只故障蜂。<br>**判定**：`tut.stepKills >= 2`。 | **8.0s 提示**：出现提示条「手势只需伸出 1 根食指划动（勿伸双指）；鼠标勿按左键直接滑过」。<br>**16.0s 降级**：若 `tut.stepKills < 2`，Fairy 自动发射 1 发浮游炮击杀第 1 只，仅需玩家补杀 1 只。 | `audio.playKill()` + `#tut-step-toast` 绿光「✔ 普攻校准完成」 + `spawnShockRing3D` (`0x38bdf8`) | 手势：`tutorial_fairy_01a`<br>鼠标：`tutorial_fairy_01b` |
| **Step 2** | **寒冰符文 `V` 控场与碎甲** | 生成 1 只 `"insulator"`（`(0, 1.55, -9.0)`，`hp = 45`，`speed = 0.20`），免疫 65% 雷伤提示条亮起。`game.mp` 锁定每秒回充至 `>= 40`。 | **操作**：伸出 **✌ 食指+中指（`HAND_STATE.SEAL`）** 在屏幕上凌空画 **`V`** 字，收回手指释放。<br>**判定**：监听 `castGlyphSpell(glyph)` 收到 `glyph === "V"` 且 `tut.stepHits >= 1`（目标被冰冻 `2.0s`）。 | **操作**：按住 **鼠标左键** 画出 **`V`** 字后松开（或按快捷键 `1`）。<br>**判定**：`castGlyphSpell` 收到 `glyph === "V"` 且成功命中该目标（累计 `1` 次）。 | **画符未识别达 2 次**：提示「画 V 时拐点尖锐再拉高；也可先点左下角 V 卡片体验效果」。<br>**18.0s 降级**：激活左下角 `#card-V` 脉动高亮，点击 `#card-V` 或按键 `1` 亦算通过。 | `audio.playSpell("V")` + 冰刺特效 `spawnIceSpikes3D` + 弹窗「✔ V 寒冰控场生效」 | 手势：`tutorial_fairy_02a`<br>鼠标：`tutorial_fairy_02b` |
| **Step 3** | **雷暴 `W` 清群与火球 `Z` 爆破** | 生成 3 只 `"glitch"` 品字阵（`z = -10.0`, `hp = 20`, 静止）+ 1 只 `"tank"`（`(0, 1.9, -12.0)`, `hp = 110`, 静止）。`game.mp = 100`（每秒补满）。 | **操作**：先以 **✌ 双指** 画 **`W`** 连锁雷暴清掉小蜂，再画 **`Z`** 赤金火球重创熔岩重甲（共需 `W` `1` 次 + `Z` `1` 次，顺序不限）。<br>**判定**：`tut.wCast >= 1 && tut.zCast >= 1`。 | **操作**：左键拖拽依次画出 **`W`** 与 **`Z`**（或按 `3` 与 `2`）。<br>**判定**：`tut.wCast >= 1 && tut.zCast >= 1`。 | **10.0s 提示**：在画板背景淡入半透明 `W` / `Z` 参考描红虚线模板（`22%` 透明度）。<br>**画错 3 次**：高亮 `#card-W` 与 `#card-Z`，允许点击卡片直接施法达标。 | `audio.playSpell("W")` + `audio.playSpell("Z")` + 屏震 `game.shake = 0.5` | `tutorial_fairy_03` |
| **Step 4** | **五指张开 / `O` 六棱护盾抗伤** | 无常驻怪，在远处 `(0, 3.2, -18.0)` 生成 1 枚演示红色脉冲弹以 `7.0` 单位/秒缓缓飞向 `CORE_POS`（不触发死血），要求玩家在命中前展开护盾挡下。`game.mp = 100`。 | **操作**：面向镜头 **🖐 张开五指（`HAND_STATE.FIVE`）** 保持 `0.35s`（`game.fiveHold >= 1.0` 触发 `castGlyphSpell("O")`）。<br>**判定**：`game.shield > 0` 且拦截 `1` 次脉冲（或成功展开护盾 `1` 次）。 | **操作**：按住左键画一个圆 **`O`** 释放，或按快捷键 **`4`** / 点击 `#card-O`。<br>**判定**：`castGlyphSpell("O")` 成功 `1` 次使 `game.shield > 0`。 | **8.0s 提示**：脉冲弹会自动在核心前 `3.0` 单位处减慢等待；提示「张开五指保持不动半秒，蓄力环满圈即出盾」。<br>**16.0s 降级**：高亮 `#card-O`，点击即可开盾通过。 | `spawnHexBarrier3D()` + `audio.playSpell("O")` + 「✔ 六棱护盾格挡成功」 | 手势：`tutorial_fairy_04a`<br>鼠标：`tutorial_fairy_04b` |
| **Step 5** | **满 SP 次元空间裂隙大招** | 强行将 `game.sp = 100`，并在中线横排生成 4 只静止 `"glitch"`（`z = -10.5`, `hp = 40`）。 | **操作**：**🤏 拇指与食指捏合（`HAND_STATE.PINCH`）** 维持捏合横向/斜向拖过屏幕距离超过 **`16%` 屏幕宽度** 后松手（或拖满触发）。<br>**判定**：`triggerSpatialRiftUltimate` 被触发 `1` 次。 | **操作**：按住 **鼠标右键** 从左向右拖拽超过 `16%` 屏宽，或直接按 **空格键 `Space`**。<br>**判定**：`triggerSpatialRiftUltimate` 被触发 `1` 次。 | **9.0s 提示**：在画面中央显示动画虚线拖拽导轨（`左下 → 右上`）；提示「双指指尖捏紧拖动一段距离撕裂屏幕」。<br>**18.0s 降级**：显示「按空格键或点右下大招卡片也可立即释放」并高亮 `#card-ULT`。 | `audio.playSpatialRift()` + 全屏裂隙动画 + 「✔ 次元空间裂隙掌握！」 | 手势：`tutorial_fairy_05a`<br>鼠标：`tutorial_fairy_05b` |
| **Step 6** | **Fairy 引力做球与 Boss 战 QTE 预览** | 在 `(0, 4.4, -18.0)` 生成 1 只教学特化投影傀儡（`kind: "glitch"` 重制标或特化 `tut_dummy`，`hp: 200`，不放技能仅受击），触发一次模拟 `executeAgentTool({ name: "deploy_gravity_well", args: { duration: 15.0 } })` 并强制开启 `game.gravityWell.qteEnabled = true` 画出金色 QTE 协同线。 | **操作**：用 **☝ 单指或 ✌ 双指悬停锁定引力核心（`dCore <= 38px` 保持 `0.55s`）**，或用 **双指/捏指沿金色虚线划斩**。<br>**判定**：触发 `triggerCoopQte(...)` 成功 `1` 次（注意：教程中允许对教学标记放宽 `hasYoukaiBoss()` 检查，仅看 `tut.allowQteInTutorial`）。 | **操作**：鼠标悬停引力球核心 `0.55s`，或按住左/右键沿金色协同线拖拽斩击。<br>**判定**：触发 `triggerCoopQte(...)` 成功 `1` 次。 | **10.0s 提示**：把引力球核心探测半径从 `38px` 放宽至 `64px`，并把核心圆环扩大闪烁引导悬停。 | 双子金蓝 X 裂隙 + 「✔ 全套体感校准完成！」 | `tutorial_fairy_06` |

---

## 四、教程 UI 界面规格（均须做 `if (ui.xxx)` 空值保护）

| DOM ID | 锚定位置与尺寸 | `z-index` | 显隐与动画时长 | 每步展示内容 |
|---|---|---|---|---|
| `#tut-hud`（新增） | `position: fixed; top: 88px; left: 50%; transform: translateX(-50%); width: min(560px, 84vw); min-height: 112px`；半透明深蓝玻璃面板 `#081124eb`，`1.5px solid #38bdf866` | `35`（低于设置弹窗 `80`、高于 `hud-top` 底边距） | 渐入 `220ms ease-out`（`opacity 0→1, translateY -12px→0`）；切步闪烁刷光 `180ms` | 顶部步数胶囊 `TUTORIAL 1/6` + 技能大字标题 + 双模式操作指南 + 底部 `#tut-step-toast` 进度提示 + 右上跳过按钮 `#btn-tut-skip`（文案：`跳过教程 (Esc)`） |
| `#tut-gesture-diagram`（新增） | 嵌入 `#tut-hud` 左侧 `84×84px` SVG 手势/键鼠示意图槽位（`gesture` 载入简化赛博手势图标 `assets/svg/tut_hand_*.svg`，`mouse` 切文字键鼠标签） | 随父容器 | 切步淡入 `160ms` | 直观展示当前步骤所需手型（单指 / 双指 VZW / 五指 / 捏指）或左键/右键图标 |
| `#tut-progress-bar`（新增） | `#tut-hud` 最底部 `height: 4px; width: 100%` | 随父容器 | 宽度平滑过渡 `260ms ease` | 按 `stepIdx / 6` 填充 `#38bdf8 → #facc15` 渐变条 |
| `#tut-stroke-guide`（新增） | 叠加于 `#overlay-canvas`（Canvas 2D 绘制，不新建 DOM） | Canvas 顶层 | `10.0s` 未通过时淡入 `alpha 0 → 0.35`（`300ms`） | 绘制 `V / W / Z / ○` 描红虚线、Step 5 拖拽虚线箭头或 Step 6 核心光环提示 |
| `.tut-highlight`（新增 CSS 类） | 动态挂载于 `#air-canvas-deck`、`#card-V/Z/W/O/ULT`、`#btn-quick-well` | 原元素层上 `+2px` 青金发光脉冲描边 | CSS `1.1s infinite alternate` 呼吸框 | 指示玩家当下应当注视或点击的高亮交互区；退出教程时遍历移除 |
| `#btn-tut-to-mouse`（新增） | `#tut-hud` 内部底部右侧小按钮，初始带 `.hidden` | 随父容器 | 摄像头未授权或 `5.0s` 无手势时移除 `.hidden`（淡入 `200ms`） | 文案：`无摄像头？切纯鼠标继续` |
| `#btn-set-tutorial`（新增） | `index.html` `#screen-settings .settings-actions` 第 1 个按钮 | 同弹窗 `80` | 随设置面板 | 文案：`重玩新手教程` |

---

## 五、教程语音台词（`generate_fixed_voices.py` 标准元组格式，均 `≤ 40` 字）

```python
TUTORIAL_LINES: list[tuple[str, str, str]] = [
    ("tutorial_fairy_00.mp3", "fairy", "欢迎接入第零节点实战演练，让我先替你校准手部同步与结印通道。"),
    ("tutorial_fairy_01a.mp3", "fairy", "第一步：仅伸出单根食指来回划切，即可用普攻清除面前的故障蜂。"),
    ("tutorial_fairy_01b.mp3", "fairy", "第一步：不按任何鼠标键，直接快速划过目标即可发动剑光普攻。"),
    ("tutorial_fairy_02a.mp3", "fairy", "第二步：伸出食指和中指并拢成双指剑指，凌空画一个 V 字冻结目标。"),
    ("tutorial_fairy_02b.mp3", "fairy", "第二步：按住鼠标左键画出 V 字，释放寒冰穿刺来控制敌军并碎甲。"),
    ("tutorial_fairy_03.mp3", "fairy", "干得好！接下来试试画出 W 释放连锁雷暴，再用 Z 召出赤金火球。"),
    ("tutorial_fairy_04a.mp3", "fairy", "高能脉冲来袭！面向镜头张开全部五指停留半秒，即可撑起六棱护盾。"),
    ("tutorial_fairy_04b.mp3", "fairy", "高能脉冲来袭！按住左键画一个圆 O 或按数字 4，立刻撑起护盾格挡。"),
    ("tutorial_fairy_05a.mp3", "fairy", "SP 已满载！把拇指和食指捏紧横向拖过屏幕，撕裂出次元空间裂隙！"),
    ("tutorial_fairy_05b.mp3", "fairy", "SP 已满载！按住右键横向拖拽或按空格键，撕裂出次元空间裂隙！"),
    ("tutorial_fairy_06.mp3", "fairy", "最后一步：我已投下引力黑洞并标出金色协战线，锁定核心或沿线斩击！"),
    ("tutorial_fairy_07.mp3", "fairy", "全套校准完成，人类与我的同步率已达标。正式攻势，现在开始。"),
]
```

---

## 六、状态钩子清单

| 时机 | 修改的 `game` 字段 / 本地状态 | 调用的核心函数 |
|---|---|---|
| **进入教程** `startTutorial()` | `game.state = "tutorial"`；`game.tut = { step: 0, kills: 0, vHit: 0, wCast: 0, zCast: 0, shieldOk: 0, riftOk: 0, qteOk: 0, stepStartedAt: now, degraded: false, allowQteInTutorial: false }`；`game.wave = 1`；`game.hp = 100`；`game.mp = 100`；`game.sp = 0` | `stopAllDialogueAudio()`；`stopBattleVoice()`；清空 `game.enemies`/`particles3d`/`vfx3d`；隐藏 `#screen-title`/`#duel-banner`/`#boss-bar-wrap`；`bgm.play("normal", { ducked: false, fadeMs: 400 })`；`playBattleVoice("tutorial_fairy_00.mp3")` |
| **各步开始** `enterTutorialStep(idx)` | 重置当步计数器；更新 `game.tut.step = idx`、`stepStartedAt = now`、`degraded = false`；第 3/4 步置 `game.mp = 100`；第 5 步置 `game.sp = 100`；第 6 步置 `game.tut.allowQteInTutorial = true`、`game.gravityWell.qteEnabled = true` | 清理残留敌人；按表调用 `spawnEnemy(...)` 或第 6 步调用 `executeAgentTool({ name: "deploy_gravity_well", args: { duration: 15.0 } })`；更新 `#tut-hud` 文案与 `.tut-highlight`；播放对应 `tutorial_fairy_0X.mp3` |
| **输入判定钩子** | `handleGestureUpdate` 须将原 `if (game.state !== "playing") return;` 放宽为 `if (game.state !== "playing" && game.state !== "tutorial") return;`；`damageEnemy` 与 `castGlyphSpell`、`triggerSpatialRiftUltimate`、`triggerCoopQte` 在 `game.state === "tutorial"` 时通知 `onTutorialAction(type, meta)` | 主循环允许粒子、剑光、护盾蓄力与 `triggerCoopQte` 生效；第 6 步放行条件改为 `(hasYoukaiBoss() || game.tut?.allowQteInTutorial)` |
| **单步完成** `completeTutorialStep()` | `game.tut.stepDone = true`；移除 `.tut-highlight`；隐藏 `#tut-stroke-guide` | `audio.playKill()`；`spawnShockRing3D(CORE_POS, 0x34d399, 8.0, 0.5)`；延迟 `1100ms` 切换至下一步或 `finishTutorial()` |
| **跳过教程** `skipTutorial()` | 恢复 `game.tut = null`；`game.skipNextStartVoice = false` | `localStorage.setItem("fairy3d_tutorial_done", "1")`；清理 `#tut-hud` 与所有 `.tut-highlight`；调用 `resetGame(true)` |
| **正常完结** `finishTutorial()` | `game.tut = null`；`game.skipNextStartVoice = true` | `localStorage.setItem("fairy3d_tutorial_done", "1")`；`playBattleVoice("tutorial_fairy_07.mp3")`；延迟 `1600ms` 清理 `#tut-hud` 并调用 `resetGame(true)`（`resetGame` 跳过 `fairy_battle_start.mp3`） |

---

## 七、验收清单（7 条）

1. 首次启动点 `#btn-start-gesture` / `#btn-start-mouse` 依次经过漫画开场与 6 步教程，跳过开场仍照常进教程，点 `#btn-tut-skip` 或按 `Esc` 立即进 Wave 1。
2. 通关或跳过后写入 `fairy3d_tutorial_done = "1"`，之后重开不再自动进教程；设置中点击 `#btn-set-tutorial` 可随时重玩且不污染正式战绩。
3. 教程内故意放任怪物撞核心，`game.hp` 保持 `>= 25` 绝不触发 `gameover`，且不会发送任何 `/api/agent/*` 请求或推进第 2 波。
4. 纯手势 6 步全部不依赖鼠标点击通过；拒绝摄像头或 `5.0s` 无手势时弹出 `#btn-tut-to-mouse` 可无缝切鼠标留在当前步继续。
5. 纯鼠标模式下关闭手势也能独立走完 6 步；左手模式下 `AIR CANVAS` 与教程指示箭头镜像一致且 `#tut-hud` 不遮挡操作区。
6. 教程完结进入 `resetGame(true)` 后不再重复播 `fairy_battle_start.mp3`，且场上无残留教学单位、无 `.tut-highlight`、血蓝 SP 重置为 Wave 1 初值（HP 100 / MP 100 / SP 0）。
7. 所有新增 DOM ID 与新增 `assets/svg/tut_*.svg` / 语音文件全部通过 `npm run check`（`C1 DOM Guard` + `C3 Assets`）。

---

## 八、新增资源清单

| 类别 | 文件名 | 说明（≤15 字） |
|---|---|---|
| 语音 | `assets/youkai/voices/tutorial_fairy_00.mp3` ～ `07.mp3`（含 `01a/b` 等 12 条） | Fairy 教程双模式分步语音 |
| 图片 | `assets/svg/tut_hand_point.svg`、`tut_hand_seal.svg`、`tut_hand_five.svg`、`tut_hand_pinch.svg` | 教程 HUD 四态手势矢量图示 |
| 音效 | 复用现有 `ArcaneAudio` 合成音效 | 无需额外新增音频资源 |
