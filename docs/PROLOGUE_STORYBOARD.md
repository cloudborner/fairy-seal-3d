# 《FAIRY 结印防线 · 3D》开局前漫画分镜设计（`docs/PROLOGUE_STORYBOARD.md`）

> 插入点：`btn-start-gesture` / `btn-start-mouse` 点击之后、新手教程（`TUTORIAL.md`）之前；**仅首次开局播放**（记录 `localStorage` key：`fairy3d_prologue_done`），支持**鼠标左键点击非交互空白区跳过当前气泡或右上角跳过按钮（`#btn-prologue-skip`（新增））/ 按 `Esc` 键直接跳过开场进入教程**。
> 绝对禁止剧透任何结局名称、三处逻辑死穴或 YouKai 姓名与正脸。

---

## 一、版式与转场规范（对齐 `docs/ref_zzz_mc/README.md`）

- **舞台容器**：`#prologue-overlay`（新增，`z-index: 90`），参考 1920×1080 标准，中央 **16:9 漫画页框** 占 `width: min(74.8vw, 1436px)`、`aspect-ratio: 16/9`（对应参考实测 `x: 242–1678, y: 135–946`），四周铺深空暗底叠加 6% 不透明度网点（`radial-gradient` halftone）。
- **分格与斜切**：每页最多 **3 格**（包含圆形画中画插框）；格间为 **`17px` 宽斜分格缝**，`9°–15°`（默认 `12°`）`/` 形斜切，边缘镶 `1.5px` 青金或暗红高亮细边；插画本体在斜切容器内采用 `object-fit: cover` 并给予足够余量。
- **唯二转场动作**：
  - **`A` 追加分格**：旧格静止微推移（5s 内 `scale 1.0 → 1.03`），新格从右侧沿斜切方向滑入覆盖右边 `38%–48%` 区域，耗时 **`320ms`**（`cubic-bezier(0.22, 1, 0.36, 1)` 先快后慢，无回弹）。
  - **`B` 整页替换**：旧页所有分格同步压暗至 **`30%` 亮度**并覆盖粗网点半调遮罩，新整页从右侧斜切滑入覆盖全框，耗时 **`380ms`**（ease-out，无回弹），滑入到位后移除旧页 DOM。
- **对话气泡**：黑底（`rgba(8, 12, 24, 0.94)`）白字粗体（`22px`）带角色尖尾的圆角框；分格滑入停稳后延迟 **`350ms`** 由缩放 `0.85 → 1.0`（`180ms`）弹出，再逐字打印台词（`28ms/字`）；沉默格展示「……」独立小气泡。

---

## 二、5 页漫画像素分镜表（总时长 `38.0s`，可点击加速或 `Esc` 跳过）

| 页号 | 起止秒 | 转场方式 | 格号与画面内容（含运镜微动） | 台词编号 | 音效 / BGM |
|---|---|---|---|---|---|
| **第 1 页** | `0.0–8.5s` | BGM 渐入 + 首格淡入；`3.5s` 触发 **`A` 追加分格**（斜角 `11°`） | **P1（左侧主格 `58%`）**：漆黑近未来空洞断层边缘，破损全息光轨悬在深空之上，一条幽蓝数据总线微弱明灭（缓慢拉近 `1.0→1.03`）。<br>**P2（右侧 `42%` `3.5s` 滑入）**：狭小局促的终端内壁，电光青蓝色的 Fairy 机械核心瞳在监控矩阵中缓缓睁开（微弱呼吸闪烁）。 | `0.4s` 旁白：`prologue_fairy_01`<br>`3.9s` Fairy：`prologue_fairy_02` | `bgm.play("normal", { ducked: true, fadeMs: 800 })`；`audio.playSealStart()` |
| **第 2 页** | `8.5–17.0s` | `8.5s` **`B` 整页替换**（斜角 `13°`）；`12.5s` **`A` 追加分格** | **P3（左侧主格 `54%`）**：低机位仰视「第零观测节点」防线甲板与青金光柱，主角立于全息操作台前，核心阵纹正自脚下升起。<br>**P4（右侧 `46%` `12.5s` 滑入）**：手部大特写——操作者抬起单手凌空指向前方光幕，指尖缠绕青蓝色以太粒子流，准备接入。 | `8.9s` Fairy：`prologue_fairy_03`<br>`12.9s` Fairy：`prologue_fairy_04` | 新增 `sfx_terminal_boot.mp3`（终端开机低鸣）；`audio.playSlash()` |
| **第 3 页** | `17.0–25.5s` | `17.0s` **`B` 整页替换**（斜角 `-12°`）；`21.2s` **`A` 追加分格** | **P5（左侧主格 `60%`）**：远端漆黑地平线被猩红网格撕开，故障蜂、熔岩重甲巨蟹与相位幽灵的红紫轮廓在深渊中集体睁眼。<br>**P6（右侧 `40%` `21.2s` 滑入）**：高空战术雷达网特写，无数红点锁定玩家指尖轨迹并高亮标记「学习中」（扫描线横扫）。 | `17.4s` Fairy：`prologue_fairy_05`<br>`21.6s` Fairy：`prologue_fairy_06` | `audio.playIntrusionGlitch()`；低频雷达扫频音 `sfx_radar_ping.mp3`（新增） |
| **第 4 页** | `25.5–32.5s` | `25.5s` **`B` 整页替换**（斜角 `14°`）；`28.5s` **`A` 追加圆形插框**（对齐 `T09` 节奏） | **P7（全幅斜切底格）**：3D 战线中段爆发绚丽冲突——蓝方引力奇点黑洞拉拢敌群，半空凌空绘出发光 `V` 寒冰、`W` 连锁雷柱与 `Z` 赤金炎爆同框轰击！<br>**P8（右下圆形插框 `28.5s` 弹出，带青蓝光环）**：Fairy 光瞳骤然放大锐聚焦，眼尾迸发声波光刺。 | `25.9s` Fairy：`prologue_fairy_07`<br>`28.9s` Fairy：`prologue_fairy_08` | `audio.playSpell("W")` 接 `audio.playSpell("Z")`（弱混音 `-9dB`） |
| **第 5 页** | `32.5–38.0s` | `32.5s` **`B` 整页替换**（斜角 `15°`）；`35.8s` **`A` 追加极窄预警格**（`18%` 宽） | **P9（主格 `82%` `T12` 倾斜全景）**：极具速度线的斜切仰拍——满 SP 捏指矢量划破整个视野，漆黑宇宙星云次元裂隙横贯战场截断红方潮水！<br>**P10（右上角 `18%` 窄格 `35.8s` 闪入，仅留半秒残影）**：纯黑杂讯背景里一抹完全被阴影掩去五官的紫红弯月微光轮廓（不出现名字、不显露正脸），沉默气泡显示「……」。 | `32.9s` Fairy：`prologue_fairy_09`<br>`36.2s` 隐藏未知声线气泡：`……`（无语音，仅 0.25s 电磁电流声） | `audio.playSpatialRift()`（`33.0s`）；`35.8s` `audio.playIntrusionGlitch()`（低音量短噪） |

> `38.0s` 结束时触发 `350ms` 黑场淡出（复刻 `runBlackFadeTransition`），直接切入《TUTORIAL.md》新手教程第 1 步。

---

## 三、开场语音台词（`generate_fixed_voices.py` 标准元组格式）

> **旁白与播报角色说明**：开场前 4 幕（无剧透要求下绝不提前暴露 YouKai 音色与身份）的旁白及解说全部由 **Fairy（`"fairy"`，`S_U4pXNs3V1`）** 统一配音，不新增多余第三方旁白声优 ID，保持与正文无缝衔接。每句严格 **`≤ 40` 字**。

```python
PROLOGUE_LINES: list[tuple[str, str, str]] = [
    ("prologue_fairy_01.mp3", "fairy", "外环第零观测节点，底层边界协议正在重构。"),
    ("prologue_fairy_02.mp3", "fairy", "晚安，或者早安，民间观测员。我是受限驻留在此的管家，Fairy。"),
    ("prologue_fairy_03.mp3", "fairy", "面前的发光总线是整座隔离带的咽喉，绝不能让异常体触碰核心。"),
    ("prologue_fairy_04.mp3", "fairy", "这里不需要笨重的制式火控，只需要你的直觉、手势与空间向量。"),
    ("prologue_fairy_05.mp3", "fairy", "侦测到红方导演脚本正在唤醒六种构装体，企图撕毁隔离防火墙。"),
    ("prologue_fairy_06.mp3", "fairy", "小心，对方会实时记录你的惯用招式并动态换兵反制。"),
    ("prologue_fairy_07.mp3", "fairy", "我会用引力场为你聚怪做球，你只需凌空画符或斩开防线破绽。"),
    ("prologue_fairy_08.mp3", "fairy", "人类与非标准终端的同步链路正在建立，准备见证空间裂隙。"),
    ("prologue_fairy_09.mp3", "fairy", "全频段协同接驳完成。在正式迎敌前，先完成一分钟的体感校准吧。"),
]
```

---

## 四、AI 生图统一规范与全 10 格生图提示词

### 1. 全局画风声明（Global Style）
`Zenless Zone Zero / modern urban cyber-arcane anime graphic novel comic panel illustration, razor-sharp bold black ink linework, high-contrast cel shading with glowing neon light trails, deep obsidian void dark backdrop (#030714), subtle halftone Ben-Day dot texture on shadows, dynamic foreshortened composition, crisp 2D digital anime art, NO text, NO speech bubbles, NO UI icons, NO watermarks.`

### 2. 角色与场景一致性档案（Consistency Bible）
- **主角观测员**：暗蓝灰机能连帽风衣配荧光青蓝缝线、无露全脸（侧影或压低帽檐 / 只聚焦手部与半身机能装备，保持玩家代入感），右手（或单手）指尖绕着淡青金全息轨迹与细碎星芒。
- **Fairy 视觉形象**：绝非人形，是一枚嵌在深蓝金属环形终端壳体内的圆形电光青蓝（`#38bdf8`）与冰白（`#f0f9ff`）机械齿轮光瞳核心，外圈带锯齿光环。
- **第零节点战场**：黑曜石反光网格地板、双排青蓝竖直霓虹光柱、远端拱形星夜地平线穹门、中央漂浮青金色五芒/多环法阵核心。
- **红方敌群配色**：深黑甲壳搭配高饱和猩红（`#ff2a6d`）与品红（`#d946ef`）熔岩/闪电裂纹。
- **安全余量铁律**：主体严格置于画面中央 `65% × 75%` 核心区域内，四周留出充足暗色背景余量，确保网页以 `±15°` 斜切裁切时不会裁掉关键头部、手部或眼瞳核心；严禁出现任何文字、拟声词或对话框。

### 3. 分格生图提示词表

| 格号 | 文件名 | 生成比例 | 正向提示词（均须前置全局画风） | 负向提示词 |
|---|---|---|---|---|
| **P1** | `p_panel_P1.png` | `1:1` | `[Global Style]`, wide view of an obsidian cyberspace frontier hanging over a deep cosmic void, glowing cyan perspective grid lines and a single fractured golden-blue data core floating in the exact center with generous dark space margin around edges, tense quiet atmosphere | `text, speech bubble, watermark, characters, crowded foreground, bright sky, white background, cropped edges` |
| **P2** | `p_panel_P2.png` | `3:4` | `[Global Style]`, close-up centered inside a dark cramped server terminal room, an electric-cyan circular mechanical iris eye (`#38bdf8` glowing core with sharp radial gear ring) awakening amidst floating blue data cables, centered composition with wide dark frame margin | `human face, anime girl body, pink or red eye, text, speech bubble, HUD, frame border, cropped circle` |
| **P3** | `p_panel_P3.png` | `1:1` | `[Global Style]`, dramatic low-angle shot centered on a lone hooded urban tactical operator standing in front of a glowing cyan-gold magic circle sanctuary core on a cyberpunk grid deck flanked by tall cyan neon pylons, back-3/4 silhouette, wide dark margins | `text, speech bubble, visible face details, bright sunlight, UI buttons, cropped legs or core` |
| **P4** | `p_panel_P4.png` | `3:4` | `[Global Style]`, dynamic close-up of a gloved cyber-tactical human hand centered in frame pointing forward into the air, swirling electric-cyan and amber arcane rune dust arcing off the fingertips against pitch-dark void background, generous margins | `extra fingers, deformed anatomy, six fingers, text, dialogue box, white background` |
| **P5** | `p_panel_P5.png` | `4:3` | `[Global Style]`, ominous cluster of stylized cyber-arcane mecha monsters silhouetted centered in a crimson spatial breach: an armored magma crab, a hovering violet-crimson phase wraith with twin scythes, and a glowing jamming eye spire emerging from dark fog, wide margins | `cute chibi, bright daytime, text, speech bubble, cropped monsters, flat cartoon` |
| **P6** | `p_panel_P6.png` | `3:4` | `[Global Style]`, abstract red-purple holographic radar matrix centered in frame scanning glowing wireframe hand geometry with red targeting reticles and danger beams converging toward the middle, dark obsidian void margins | `readable words, numbers, letters, text, speech bubble, bright background` |
| **P7** | `p_panel_P7.png` | `16:9` | `[Global Style]`, explosive action centerpiece showing a swirling indigo gravity black hole vortex pulling neon monsters together while jagged blue ice crystals, yellow chain lightning arcs, and a blazing amber meteor collide at the exact center of the cyber grid arena | `text, sound effects letters, comic bubbles, blurred motion, cropped explosion center` |
| **P8** | `p_panel_P8.png` | `1:1` | `[Global Style]`, macro symmetric portrait of a single luminous electric-blue mechanical gear eye centered in frame emitting razor-sharp icy white acoustic rays and cyan sparks on a deep cobalt void background, wide margin for circular crop | `human eyeball, flesh eyelid, red pupil, text, square border, off-center` |
| **P9** | `p_panel_P9.png` | `16:9` | `[Global Style]`, Dutch-angle tilted ultra-dynamic panorama centered on a colossal glowing cyan-gold jagged spatial rift tearing open across a cyber battlefield, revealing a deep star-filled cosmic nebula inside the tear splitting dark enemy waves apart | `text, UI overlay, speech bubble, flat lighting, cropped rift` |
| **P10** | `p_panel_P10.png` | `9:16` | `[Global Style]`, ultra-minimalist eerie vertical sliver centered in deep crimson-black static interference, only a faint shadowed crescent curve of a hidden magenta-rose glow (`#ff2a6d`) barely visible through analog CRT glitch bands, pure darkness margins | `full face, clear character body, readable text, speech bubble, bright light, blue colors` |

---

## 五、新增资源清单

| 类别 | 文件名 | 说明（≤15 字） |
|---|---|---|
| 语音 | `assets/youkai/voices/prologue_fairy_01.mp3` ～ `09.mp3` | Fairy 开场漫画旁白 9 句 |
| 图片 | `assets/prologue/p_panel_P1.png` ～ `P10.png` | 开局漫画 10 格高清无字插画 |
| 音效 | `assets/sfx/sfx_terminal_boot.mp3` | 终端核心苏醒低频启动音 |
| 音效 | `assets/sfx/sfx_radar_ping.mp3` | 红方雷达锁定扫描警报音 |
