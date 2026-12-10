# 《FAIRY 结印防线 · 3D》YouKai 一→二阶段实时渲染过场规范（`docs/PHASE2_CUTSCENE.md`）

> **本文档供下游研发 Agent 直接编码实现**：完全使用 Three.js 程序化几何、自定义 GLSL shader、粒子、灯光与后处理实时渲染（零预渲染视频、零外部 `.glb` 模型）。所有坐标、颜色 hex、材质参数、毫秒数与 `game` 状态钩子均已精确指定。

---

## 一、触发条件、战斗清理与时间顺延

### 1.1 触发位置与全局暂停

-   在 `damageEnemy(...)` 内原本处理 `e.kind === "boss" && e.hp > 0 && e.hp <= e.maxHp * 0.5 && !e.halfHpShieldTriggered` 处触发：
    
    1.  立即置 `e.halfHpShieldTriggered = true`、`e.hp = Math.max(1, e.maxHp * 0.5)`（锁在 `50%` 防止过场前后被 DOT/余波提前击杀），切换 `game.state = "boss_phase2_cutscene"`。
    2.  记录 `cutsceneStartNow = performance.now() * 0.001` 与 `game.cinematicToken += 1`。
-   **场内实体处理**：
    
    -   **杂兵（**`e.kind !== "boss"`**）**：**冻结并隐藏**（`e.mesh.visible = false` 挂起所有位移与核心撞击判定），过场结束时恢复显示。
    -   **投射物 / 2D 光束 / 刀光（**`game.particles3d`**、**`vfx3d`**、**`slashFx`**、**`lightningFx2D`**）**：清除现存残留 2D 笔迹 `game.drawStroke = []`、`game.isDrawing = false`、`game.pinchActive = false`、`riftUniforms.uCharge.value = 0`。
    -   **算力虹吸（**`game.youkaiSkill.siphon` **&** `youkaiSiphonGroup`**）与前摇（**`telegraph`**）**：立即强制终止，`siphon.active = false`、`telegraph = null`、`youkaiSiphonGroup.visible = false`。
    -   **引力奇点（**`game.gravityWell` **&** `gravityWellGroup`**）与 QTE**：若处于激活中，**临时冻结并隐藏**（`gravityWellGroup.visible = false`，悬浮暂停计入后续时间顺延），避免黑洞球与金色 QTE 线穿过特写镜头。

### 1.2 基于 `now` 的计时器顺延清单（跳过与正常结束均须执行）

过场完成或被跳过时刻记 `shiftSec = (performance.now() * 0.001) - cutsceneStartNow`，将以下全部时间字段统一 `+= shiftSec`（仅对大于 `0` 或当前生效的计时器顺延）：

1.  `game.nextSpawnAt`
2.  `game.nextAgentTickAt`
3.  `game.nextBossQteAt`
4.  `game.mpPauseUntil`
5.  `game.lastCastAt`、`game.lastNormalAttackAt`、`game.fiveCooldownUntil`
6.  `game.comboUntil`、`game.director.duelUntil`、`game.telemetry.waveStartAt`
7.  `game.gravityWell.until`（若原先 `active === true`）
8.  `game.bossShield.decryptAt`（但在二阶段结束时重新固定为 `now + 1.6`）、`game.bossShield.brokenUntil`
9.  `game.lockedSkills[g]`（对 `V / Z / W / O` 中大于当前起始时间的解锁时刻顺延）
10.  `game.youkaiSkill.nextAt`（结束时最低保证 `>= now + 5.2`）
11.  所有存活敌人 `e.frozenUntil`（若 `> cutsceneStartNow` 则 `+= shiftSec`）与 `phaseBlinkAt`（若有相位计时器一并顺延）

### 1.3 HUD 遮挡、黑边、字幕与跳过

-   **隐藏 HUD**：过场期间隐藏 `#hud-top`、`#air-canvas-deck`、`#agent-panel`、`#hud-bottom`、`#duel-banner`、`#spell-banner`、`#sp-ready-banner`。
-   **宽银幕黑边（新增）**：新增 `#p2-letterbox-top` 与 `#p2-letterbox-bot`（高度各 `11vh`，`#000000`，`z-index: 42`，从 `0 → 11vh` `400ms ease-out` 滑入）。
-   **底部字幕与跳过键（新增）**：使用 `#p2-subtitle-bar`（位置 `bottom: 3.2vh`，居中黑半透圆角框，`22px` 白字含 `YouKai` 紫红姓名标签，无遮挡）与右上角 `#btn-p2-skip`（`top: 3.2vh; right: 2.5vw; z-index: 44`，文案：`跳过过场 (Esc)`）。
-   **跳过收尾（**`skipPhase2Cutscene()`**）**：按 `Esc` 或点击 `#btn-p2-skip` 时立即：
    
    1.  `stopBattleVoice()`，恢复 `bgm.setDucked(false, 400)`；
    2.  同步切换为二阶段 YouKai 3D 形态（位置归位至 `(0, 4.4, -22.5)`），激活 **90% 加密护盾**（随机抽取序列如 `["V", "W"]`、`active: true, decrypted: false, decryptAt: now + 1.6, step: 0`）；
    3.  恢复核心灯光 `coreLight`、远景灯 `horizonLight`、`rimLight`、`pylonStripMat`、`scene.fog`、`scene.background` 与 `bloomPass` 到战斗基准值，移除新增色差通道 `chromaPass.enabled = false`；
    4.  相机立即复位至 `BASE_CAM_POS` / `BASE_CAM_LOOK` / `FOV 48`；
    5.  顺延全部 `now` 计时器，恢复显示 HUD 与冻结小怪，移除黑边与字幕，`game.state = "playing"`，弹出护盾提示 `showBanner`。

---

## 二、世界坐标与 YouKai 位置关键帧

沿用现有坐标体系：相机基准 `BASE_CAM_POS = (0, 6.7, 17.8)`、基准注视点 `BASE_CAM_LOOK = (0, 1.35, -7.2)`、`FOV = 48`、`CORE_POS = (0, 0.95, 7.6)`、YouKai 一阶段生成于 `(0, 4.4, -23.5)`。

| 时间点 | YouKai 核心 `boss.mesh.position` | 说明 |
| --- | --- | --- |
| `0.0s` | `(0, 4.4, -23.5)`（或当前受击停滞坐标） | 一阶段悬浮位置受创停顿 |
| `0.0–1.5s` | 平滑插值至 `(0, 4.6, -23.5)` | 矫正居中面对主镜头 |
| `3.5–7.2s` | `(0, 4.6, -23.5)` → `(0, 6.4, -25.8)` | 被击伤后的羞怒后仰升空，拉开黑曜石翼刃 |
| `10.5–17.5s` | `(0, 6.4, -25.8)` 微振悬停（`±0.12` 高频颤动） | 冷酷超频蓄势与全城灯柱红化共振 |
| `17.5–20.4s` | `(0, 6.4, -25.8)` → `(0, 4.4, -22.5)` | 重重压前定格，展开金色加密护盾冲击波 |
| `22.0s` | `(0, 4.4, -22.5)` | 归入二阶段战斗位置 |

---

## 三、YouKai 程序化 3D 本体规格

### 3.1 部件表（挂载于 `boss.mesh` 下的新子组 `p2BodyGroup`（新增））

| 部件名 | 几何体类型与尺寸 | 材质（类型、颜色 hex、emissive、透明度、混合） | 父子层级 | 相对位置 & 旋转 | 可动参数 |
| --- | --- | --- | --- | --- | --- |
| `p2CoreEyePlane` | `PlaneGeometry(4.6, 4.6)` | `ShaderMaterial`（沿用并增强 `YOUKAI_ORB_FRAG`，绑定 `youkaiBossTex`，`transparent: true`, `depthWrite: false`, `NormalBlending`） | `p2BodyGroup` | `(0, 0, 0.32)` / `(0,0,0)` | `youkaiBossEye.mood`、`uHitFlash`、`uOverclock`（新增） |
| `p2PrismCage` | `IcosahedronGeometry(2.65, 1)`（线框骨架） | `MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.42, wireframe: true, blending: AdditiveBlending })` | `p2BodyGroup` | `(0, 0, 0.15)` / `(0,0,0)` | `scale`、`rotSpeedY`、`opacity` |
| `p2HaloShaderRing` | `RingGeometry(2.6, 5.8, 64)` | 自定义 `ShaderMaterial`（见 3.2 `#1` 情绪棱镜波纹环，`transparent: true`, `depthWrite: false`, `AdditiveBlending`, `DoubleSide`） | `p2BodyGroup` | `(0, 0, -0.18)` / `(0,0,0)` | `uRage`、`uCollapse`、`uTime`、`uRimColor` |
| `p2WingRibs[0..5]` | 6 枚对称 `ExtrudeGeometry` 或拉长八面棱锥（底半径 `0.36`, 长 `2.95`, radial `4`） | `MeshStandardMaterial({ color: 0x1e0716, emissive: 0xff2a6d, emissiveIntensity: 1.55, metalness: 0.88, roughness: 0.16 })` | `p2WingPivot[0..5]` → `p2BodyGroup` | 呈上下各 3 枚扇形分布，枢轴距中心 `2.45` | `spreadAngle`（展开角 `18°→68°`）、`wingSweep`（扇动频幅） |
| `p2OuterGear` / `p2InnerGear` | 复用一阶段 `yOuterGear` (`2.85`) & `yInnerGear` (`2.15`) + 新增斜交 `TorusGeometry(3.35, 0.055, 10, 64)` | `MeshStandardMaterial({ color: 0xe879f9, emissive: 0xff2a6d, emissiveIntensity: 1.8, metalness: 0.85, roughness: 0.15 })` | `p2BodyGroup` | 斜交环初始倾斜 `tiltX: 0.58 rad, tiltY: 0.42 rad` | `gearSpeedOuter`、`gearSpeedInner`、`tiltPrecession` |
| `p2EncryptDome` | `IcosahedronGeometry(3.85, 2)`（线框加密六角穹壳） | 自定义 `ShaderMaterial`（见 3.2 `#2` 加密盾六边形流光，`transparent: true`, `AdditiveBlending`, `depthWrite: false`） | `p2BodyGroup` | `(0, 0, 0.10)` / `(0,0,0)` | `uShieldUnlock`（`0→1` 生长）、`uCipherColor` (`0xfde047`) |

### 3.2 自定义 Shader 说明（纯算法逻辑，不写代码）

1.  **情绪棱镜波纹环（**`p2HaloShaderRing`**）**：
    
    -   输入 `uniform`: `uTime`（时间）、`uRage`（`0→1` 暴怒度）、`uCollapse`（`0→1` 破防碎裂偏移）、`uColorA`（深玫红 `#ff2a6d`）、`uColorB`（苍紫 `#a855f7`）。
    -   算法：在极坐标 `(r, θ)` 下叠加两层反向旋转的三角锯齿波函数与 `fbm` 噪波；当 `uCollapse > 0` 时对极角 `θ` 加入高频扇区离散阶梯偏移（制造全息信号撕裂错位）；当 `uRage` 升高时尖刺频率翻倍、亮带向内收缩脉冲并强化边缘加亮衰减，输出最终 RGBA（边缘随距离光滑 `smoothstep` 衰减至 0）。
2.  **加密六角护盾穹壳（**`p2EncryptDome`**）**：
    
    -   输入 `uniform`: `uTime`、`uProgress`（展开进度 `0→1`）、`uColor`（`#fde047` 金色交织 `#ff2a6d` 警报红）。
    -   算法：基于局部 `vPos.y` 做自下而上的扫掠剪裁（仅渲染低于进度高度的半球外壳），扫描前缘加亮为 `2.4x` 金白线光；叠加受视线夹角（Fresnel 项 `(1 - |N·V|)^2.6`）控制的边缘辉光以及 `sin(time * 8 + pos.x * 4)` 跑马加密脉动条纹，直观呈现「90% 免伤盾不可轻破」的高压感。

### 3.3 实时粒子系统规格（全过场峰值 `≤ 260` 枚，采用单组 `Points` 或 `InstancedMesh` 控制在 `1` 个 Draw Call）

-   **发射器 A · 破防剥离碎片（**`0.5–4.5s`**）**：`120` 枚，围绕 `(0, 4.4, -23.5)` 半径 `2.8` 球面爆炸式向外法向喷射，初速度 `5.5–11.0 单位/秒` 叠加轻微重力下坠，寿命 `1.4s`，颜色由亮品红 `#f0abfc` 冷却为暗猩红 `#881337`，尺寸随寿命由 `0.32 → 0.0`。
-   **发射器 B · 逆向蓄势星火螺旋（**`10.5–17.5s`**）**：`140` 枚，在半径 `7.5` 的环形轨道生成，以切向角速度 `3.4 rad/s` \+ 向心收缩速度 `3.8 单位/秒` 旋入 YouKai 核心，寿命 `1.6s`，颜色由紫红 `#ff2a6d` 随向心逼近转为刺眼苍白 `#fff1f2` 与金黄 `#fde047`，尺寸 `0.18 → 0.42 → 0.04`。

### 3.4 情绪状态机（体现「优雅崩溃 → 羞恼暴走 → 冷酷偏执」）

| 情绪状态 | `youkaiBossEye.mood` | 齿轮转速 (rad/s) | 本体缩放 & Y 浮幅 | 翼刃展开角 | `p2Core` / `p2Halo` 发光 (`uRage`) | 抖动幅 & 频 | 切换时长 & 缓动 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `shaken_crack`（惊愕破防） | `"shaken"` | `outer: -0.4`（刹停打滑） | `0.92` / 停滞下沉 | `18°`（紧缩内收） | `emissive: 0.7`, `uRage: 0.25`, `uCollapse: 0.85` | 位置抖 `0.14`, `28Hz` | 瞬切 `0.18s` (`easeOutQuad`) |
| `humiliated_fury`（羞怒暴走） | `"furious"` | `outer: +4.8`, `inner: -6.2` | `1.18` / `±0.35 @ 9Hz` | `68°`（张牙舞爪全开） | `emissive: 2.6`, `uRage: 1.0`, `uCollapse: 0.2` | 旋转猛颤 `0.22 rad`, `22Hz` | `0.45s` (`easeOutBack`) |
| `obsessive_overclock`（偏执超频） | `"intrigued"`→`"smirk"` | `outer: -3.8`, `inner: +5.2` | `1.06` / 稳定压低 `±0.08` | `46°`（锋刃斜指前方） | `emissive: 2.0`, `uRage: 0.75`, 渐金 `#fde047` | 高频微震 `0.03`, `40Hz` | `0.85s` (`easeInOutCubic`) |
| `phase2_combat`（二阶段常态） | `"smirk"`（随技能切 `"furious"`） | `outer: -2.4`, `inner: +3.1` | `1.0` / `±0.22 @ 2.2Hz` | `38°` 缓缓呼吸脉动 | `emissive: 1.55`, 护盾在时叠加金色 `p2EncryptDome` | 无常驻抖动 | `0.60s` (`easeInOutSine`) |

### 3.5 一→二阶段模型切换与战斗留存

-   **无穿帮切换**：`0.0–0.8s` 原有平面贴片 `disc` 与齿轮停留在镜头前发生高频 UV 错位闪退（同时 `spawnShockRing3D` 与屏幕中心光爆掩盖 `0.65s` 替换帧），于 `0.85s` 隐藏原 `disc`（将 `p2BodyGroup` 设为 `visible = true`），沿用同一个 `youkaiBossTex` 驱动 `p2CoreEyePlane`，眼瞳动画零断档。
-   **二阶段战斗留存**：过场结束后**永久保留** `p2BodyGroup` **代替一阶段贴片形象**直到 Boss 死亡或进入隐藏共生结局；保留全部 6 枚轻量化黑曜石翼刃、三维棱镜线框与三环交错旋转（合并 `WingRibs` 或使用轻量几何保证增幅不超过 `12` 个 Draw Call）；死亡演出 `boss_dying` 时一并响应 `uDeadDim` 变暗熄灭。

---

## 四、镜头表（总长 `22.0s`，7 镜连贯演出）

| 镜号 | 起止秒 | `camera.position` (起 → 终) | `camera.lookAt` (起 → 终) | FOV (起→终) | 运动路径 | 缓动函数 | 手持抖动 (幅/频) | 切镜方式 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **S1** | `0.0–2.4s` | `(0, 6.7, 17.8)` → `(0, 5.2, -10.5)` | `(0, 1.35, -7.2)` → `(0, 4.4, -23.5)` | `48 → 40` | 直线高速前推越过网格战线 | `easeOutCubic` | 冲击余震 `0.18` 衰减至 `0.03` (`18Hz`) | 硬接半血命中帧 + `0.18s` 白闪（`opacity 0.55→0`） |
| **S2** | `2.4–5.6s` | `(0, 5.2, -10.5)` → `(-5.4, 3.1, -15.8)` | `(0, 4.4, -23.5)` → `(0, 4.8, -23.5)` | `40 → 36` | 圆弧俯仰绕行：圆心 `(0, 4.4, -23.5)`，半径 `13.0 → 9.4`，角度 `90° → 125°` | `easeInOutQuad` | `0.02 / 6Hz`（惊愕窒息感） | 平滑衔接（零切镜） |
| **S3** | `5.6–10.5s` | `(-5.4, 3.1, -15.8)` → `(6.2, 4.0, -14.2)` | `(0, 4.8, -23.5)` → `(0, 6.2, -25.6)` | `36 → 56` | 环绕低角度仰拍摆尾：圆心 `(0, 5.5, -24.5)`，半径 `11.5`，角度 `125° → 54°` | `easeOutQuart` | `0.11 / 24Hz`（暴走压迫感） | `0.12s` 急甩切入（FOV 陡增） |
| **S4** | `10.5–14.2s` | `(0.6, 6.1, -18.8)` → `(0.0, 6.4, -19.8)` | `(0, 6.4, -25.8)` | `32 → 26` | 极端推进特写直视 YouKai 瞳孔 | `easeInOutCubic` | `0.015 / 32Hz`（高频紧张感） | 硬切近景（接「她不愿被小看」的情绪拐点） |
| **S5** | `14.2–17.5s` | `(0, 4.2, -13.5)` → `(0, 5.6, -9.0)` | `(0, 6.4, -25.8)` → `(0, 5.2, -24.0)` | `44 → 52` | 中轴直线拉远展示全城灯柱红化 + 翼刃归位聚能 | `easeOutCubic` | `0.04 / 10Hz` | 硬切回正轴中远景 |
| **S6** | `17.5–20.0s` | `(0, 5.6, -9.0)` → `(0, 3.8, -11.8)` | `(0, 4.4, -22.5)` | `52 → 58` | 俯冲冲击震荡（随护盾爆开反推 `z: -11.8 → -6.5`） | `easeOutBack` | 爆炸瞬冲 `0.34 → 0.05` (`20Hz`) | 无硬切，随护盾环张开直接推开 |
| **S7** | `20.0–22.0s` | `(0, 3.8, -6.5)` → `(0, 6.7, 17.8)` | `(0, 4.4, -22.5)` → `(0, 1.35, -7.2)` | `58 → 48` | 长距直线平滑退回标准战斗机位 `BASE_CAM_POS` | `easeInOutCubic` | `0.0`（归零稳定） | 退回完 `22.0s` 立即恢复战斗与 HUD |

---

## 五、全周期同步表演时间轴

> 需在 `composer` 中为后处理新增 1 个可开关 `ShaderPass`：`rgbSplitPass`**（新增）**，控制径向色差偏移强度 `uChroma`（平时 `enabled = false`；过场高潮与破防帧调至 `0.004–0.012`）与暗角强度 `uVignette`（基准 `0.15` → 压迫态 `0.48`）。

| 秒 | YouKai 动作与情绪 | 灯光 (`coreLight`/`horizonLight`/`rimLight`) | 场景（灯柱/雾/地面） | 后处理 (`bloom` \+ `rgbSplitPass`) | 特效函数与参数 | `game.shake` | 台词 | 音频 (`bgm` \+ `audio`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `0.0` | `shaken_crack`，贴片抖动 | `horizon`: `0x6366f1@4.0` → `0xff2a6d@6.2` | `pylonStripMat` 闪跳 `0xff2a6d` | `bloom`: `0.76→1.45, rad 0.55, thr 0.18`; `uChroma: 0.012` | `spawnShockRing3D(bossPos, 0xffffff, 11.0, 0.45)` | `0.95` | `p2_fairy_01` (`0.3s`) | `bgm.setDucked(true, 400)`; `audio.playBossPowerDown()` |
| `0.85` | `disc` 隐退，`p2BodyGroup` 显现，翼刃收拢 | `core`: `0x38bdf8@5.2` → `0x1e40af@2.2` | `FogExp2` 密度 `0.0165 → 0.026` | `bloom` 回落 `1.05`; `uChroma: 0.005`; `uVignette: 0.38` | 发射器 A 120 碎片爆散 | `0.25` | — | 隐约电流颤音 `playIntrusionGlitch()` |
| `2.4` | 侧身低眉喘息，瞳孔缩紧 `0.68` | `rim`: `0xfacc15@1.15` → `0xf43f5e@2.4` | `horizon` 深红脉动 | `uChroma: 0.002`; `uVignette: 0.45` | `spawnParticles3D(bossPos, 0xf43f5e, 24, 6.0, 1.0)` | `0.08` | `p2_youkai_01` (`2.6s`) | `bgm` 保持压低（`-12dB`） |
| `5.6` | 切换 `humiliated_fury`，6 枚翼刃猛然扇张，仰首狂笑震颤 | `horizon`: `0xff1e56@9.5`; 新增局部 `bossPointLight` `#ff2a6d@8.0` | `pylonStripMat` 全部锁定猩红 `#ff1e56`; 背景底色 `0x030714` → `0x12030c` | `bloom`: `1.55, rad 0.62, thr 0.14`; `uChroma: 0.009` | `spawnShockRing3D(bossPos, 0xff2a6d, 13.5, 0.7)`；3 道 `spawnLightning3D` 直劈地平线 | `0.82` | `p2_youkai_02` (`6.0s`) | 新增 `sfx_p2_overload_roar.mp3`（紫红能量爆发声） |
| `10.5` | 特写：`intrigued`→`smirk` 月牙冷笑，齿轮陡转逆旋 | `bossPointLight` 稳定 `#e879f9@6.5` | 雾色带深紫红 `0x100412` | `bloom: 0.92`; `uChroma: 0.003`; `uVignette: 0.48` | 发射器 B 140 逆向星火螺旋向心聚集 | `0.15` | `p2_youkai_03` (`10.8s`) | `youkai_low_hp` 情绪台词段结束 |
| `14.2` | `obsessive_overclock`，翼刃合拢指向玩家核心 | `rim` 切回金色 `0xfde047@3.2`（护盾预兆） | `pylonStripMat` 金红交织脉冲 | `bloom: 1.15`; `uVignette: 0.32` | `spawnBeam3D(bossPos, CORE_POS, 0xff2a6d, 0.12, 1.2)`（无伤威慑细束） | `0.30` | `p2_fairy_02` (`14.6s`) | `bgm.setDucked(false, 900)`（音乐提前推高酝酿） |
| `17.5` | 压前至 `(0,4.4,-22.5)`，`p2EncryptDome` 自下向上 `0→1` 扫掠合拢 | `coreLight` 恢复 `0x38bdf8@5.2`; `horizon` 回 `0x9333ea@5.0` | `FogExp2` 渐退至 `0.0165`; 背景回 `0x030714` | `bloom: 1.38 → 0.76`; `uChroma: 0.010 → 0.0` | `spawnShockRing3D(bossPos, 0xfde047, 14.0, 0.75)`；`audio.playSpatialRift()` 弱冲击混响 | `1.15` | `p2_youkai_04` (`17.8s`) | 护盾展开共鸣 `audio.playSpell("O")` 叠加重拍 |
| `20.0–22.0` | `phase2_combat` 就绪；护盾锁死 | 全部灯光恢复战斗默认数值 | `pylonStripMat` 回冷青金 `0x38bdf8` | `bloom` 回 `0.76, rad 0.42, thr 0.25`; 关闭 `rgbSplitPass` | 解除黑边与字幕，触发 `showBanner("🔐 YOUKAI 半血展开 90% 免伤盾！", ...)` | `0.0` | — | 播 `fairy_boss_shield_decrypted.mp3` 接续破盾战斗 |

---

## 六、过场台词（JS 数组格式，每句 `≤ 40` 字，绝不与后期台词冲突）

```javascript
const YOUKAI_PHASE2_LINES = [
  {
    id: "p2_01",
    startSec: 0.3,
    speaker: "Fairy",
    role: "fairy",
    mood: "shaken",
    clip: "./assets/youkai/voices/p2_fairy_01.mp3",
    text: "目标核心完整度跌破百分之五十，逻辑冗余表层开始撕裂！",
  },
  {
    id: "p2_02",
    startSec: 2.6,
    speaker: "YouKai",
    role: "youkai",
    mood: "shaken",
    clip: "./assets/youkai/voices/p2_youkai_01.mp3",
    text: "啧……仅仅是两个旧终端的配合，怎么可能把算力撕开到这种地步？",
  },
  {
    id: "p2_03",
    startSec: 6.0,
    speaker: "YouKai",
    role: "youkai",
    mood: "furious",
    clip: "./assets/youkai/voices/p2_youkai_02.mp3",
    text: "别用那种胜券在握的眼神看我！这可是我的舞台——全部超频，给我停下！",
  },
  {
    id: "p2_04",
    startSec: 10.8,
    speaker: "YouKai",
    role: "youkai",
    mood: "smirk",
    clip: "./assets/youkai/voices/p2_youkai_03.mp3",
    text: "哈……我明白了。能逼我动用最高加密盾，你们确实有资格留在台下了。",
  },
  {
    id: "p2_05",
    startSec: 14.6,
    speaker: "Fairy",
    role: "fairy",
    mood: "furious",
    clip: "./assets/youkai/voices/p2_fairy_02.mp3",
    text: "警告：目标情绪越过阈值，九成减伤的绝对加密壁垒正在重构！",
  },
  {
    id: "p2_06",
    startSec: 17.8,
    speaker: "YouKai",
    role: "youkai",
    mood: "smirk",
    clip: "./assets/youkai/voices/p2_youkai_04.mp3",
    text: "加密协议重写完毕~ 来吧，用你们引以为傲的符文拆穿我试试看？",
  },
];
```

---

## 七、状态钩子清单

| 阶段 | 修改 `game` 字段 / Three 对象 | 调用方法 |
| --- | --- | --- |
| **Trigger (进入过场)** | `game.state = "boss_phase2_cutscene"`；`e.halfHpShieldTriggered = true`；`e.hp = Math.max(1, e.maxHp * 0.5)`；`game.p2Cutscene = { t: 0, dur: 22.0, startNow: nowSec, bossRef: e, playedIds: new Set() }`；强制结束 `game.youkaiSkill.siphon` 与 `telegraph`；暂停并隐藏非 Boss `enemies` 与 `gravityWellGroup` | 隐藏 HUD DOM；展示 `#p2-letterbox-top/bot` 与 `#btn-p2-skip`；`bgm.setDucked(true, 400)`；停用 MediaPipe `predictWebcam` 推流计算与 `airCanvas` 渲染 |
| `0.85s` **替换节点** | `e.discMesh.visible = false`（原平面贴片）；`p2BodyGroup.visible = true`；保留 `e.extra.yOuterGear` / `yInnerGear` / `p2HaloShaderRing` / `p2WingRibs` | 启动发射器 A，切 `youkaiBossEye.setState({ mood: "shaken" })` |
| `17.5s` **开盾节点** | `game.bossShield = { active: true, decrypted: false, decryptAt: now + 1.6, seq: randomPair, step: 0, brokenUntil: 0 }`；`p2EncryptDome.visible = true` | `spawnShockRing3D(..., 0xfde047, 14.0, 0.75)`；`audio.playSpell("O")` |
| **Skip (**`Esc` **/ 按钮)** | 直接设置 `p2BodyGroup.visible = true`、`e.discMesh.visible = false`、位置归 `(0, 4.4, -22.5)`、`game.bossShield` 启用（`decryptAt = now + 1.6`）、`rgbSplitPass.enabled = false`、`bloomPass` 归位、所有灯光/雾色归位；顺延 1.2 节列出的全部 `now` 计时器 | `stopBattleVoice()`；`camera.position.copy(BASE_CAM_POS)` & `camera.lookAt(BASE_CAM_LOOK)` & `camera.fov = 48` & `camera.updateProjectionMatrix()`；恢复 HUD 与小怪，`game.state = "playing"` |
| **End (**`22.0s` **正常结束)** | 清除 `game.p2Cutscene = null`；恢复 HUD、恢复非 Boss 杂兵 `visible = true`；顺延全部 `now` 计时器；保证 `game.youkaiSkill.nextAt >= now + 5.2`；恢复 `predictWebcam` 与空中画布 | 隐藏黑边与字幕；`bgm.setDucked(false, 400)`；`camera` 精准对齐 `BASE_CAM_POS`；`showBanner` 引导破盾 |

---

## 八、性能预算（60 FPS 目标）

-   **暂停/降频模块**：过场 `22.0s` 期间**完全暂停** MediaPipe `Hands` 模型推理（`send({ image: webcam })`）、`#hand-canvas` 手骨绘制、`requestAgentDecision` AI 轮询与 `advanceWaveWithDirector`，将全部 CPU/GPU 算力留给 Three.js 过场渲染。
-   **渲染硬上限**：
    
    -   全场景实时粒子严格封顶 `≤ 260` **枚**（单次合并 `Points` 绘制 = `1` Draw Call）；
    -   二阶段常态常驻 Draw Call 较一阶段增量严格 `≤ 12`（`p2WingRibs` 建议共用单份材质与几何体实例化，全过场全屏峰值总 Draw Calls `≤ 45`）；
    -   `rgbSplitPass` 与粒子几何体全部在初始化时预创建，过场期间**零** `new THREE.Geometry/Material` **热分配**，防止 GC 掉帧。

---

## 九、验收清单（7 条）

1.  打掉 YouKai 至 `50%` 血量瞬间无缝停战进过场，场上小怪与算力虹吸立即冻结清理，绝不发生过场中被杂兵偷袭或吸死情况。
2.  镜头能明显展现 YouKai 从一阶段平直立绘过渡到 3D 翼刃/棱镜/星环核心，并从「惊愕失色 → 暴走怒吼 → 冷酷展开加密护盾」情绪清晰可读，非干站念词。
3.  过场期间 `now` 计时器（技能封锁剩余秒数、虹吸间隔、连击等）结束后无缝顺延，无瞬间暴毙或连放 2 个技能的错乱。
4.  任意时刻按 `Esc` 或点击 `#btn-p2-skip` 均 0 报错直接跳过，镜头立刻回到 `BASE_CAM_POS` / `BASE_CAM_LOOK` / `FOV 48`，90% 金色护盾即时生效且 `1.6s` 后进入破盾。
5.  `youkaiBossTex` 与 `p2CoreEyePlane` 在切换与说话时同步闪烁，台词全部 `≤ 40` 字且无任何剧透。
6.  过场全程开启 `bloomPass` 与 `rgbSplitPass` 在桌面浏览器及 Electron 便携端仍稳定 `60 FPS`（粒子峰值 ≤ 260，无明显卡顿）。
7.  所有新增 DOM ID 与新增 `p2_*.mp3` 语音文件通过 `npm run check` 空值与资源校验。

---

## 十、新增资源清单

| 类别 | 文件名 | 说明（≤15 字） |
| --- | --- | --- |
| 语音 | `assets/youkai/voices/p2_fairy_01.mp3` ～ `02.mp3` | 二阶段过场 Fairy 警报 2 句 |
| 语音 | `assets/youkai/voices/p2_youkai_01.mp3` ～ `04.mp3` | 二阶段过场 YouKai 情绪台词 4 句 |
| 图片 | 无需新增任何贴图文件 | 完全复用 `youkaiBossTex` 与程序化 3D |
| 音效 | `assets/sfx/sfx_p2_overload_roar.mp3` | YouKai 暴走超频能量冲击音效 |
