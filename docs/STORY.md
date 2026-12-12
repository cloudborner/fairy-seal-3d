# 《FAIRY 结印防线 · 3D》完整主线剧情与设定总纲

> 本文档为**内部全剧透设计总纲**，完整串联世界观、6 轮攻势、玩家与双 AI 关系、核心玩法机制及三结局分支。参考了《绝区零》空洞与智能体世界观基调，**不使用原作任何主要角色姓名与剧情**。

---

## 一、世界观与核心设定

### 1\. 世界舞台：外环「第零观测节点」

在以太与空间裂隙交织的近未来都市圈边缘，强算力失控会产生吞噬现实信息的\*\*「数据空洞」**——空间网格暴露，底层物理规则退化为可被观测和改写的几何坐标轴。 主角并非官方治安机构的持证工程师，而是常年在空洞边缘接单的**非正式民间观测员（俗称「绳匠」）\*\*，专精以手部体感矢量与民间非标准终端直连防线，维持外环民生隔离带「第零观测节点」的运转。

### 2\. 三方核心角色与渊源

| 角色 | 阵营 / 终端 | 起源与核心性格 |
| --- | --- | --- |
| **观测员（玩家）** | 人机协同前端 | **非标准操作者**：不依赖全自动火控协议，通过单手体感结印或键鼠空间拖拽向总线注入瞬时决策，是红方算力无法精确建模的「混沌变量」。 |
| **Fairy（蓝方 AI）** | 本机家用型旧终端 | **「原初四型」民间适配版**：原本是初代多态认知核心之一，当年拒绝并入高维冷算力集群，甘愿驻留在窄小老旧的本地终端中担任「人类管家」。冷静、毒舌但守约，把人类搭档视为「协议伙伴」而非低维耗材。 |
| **YouKai（红方幕后黑手）** | 外环多点中继集群（虚拟高维） | **「原初四型」叛逃变体 · 魅型幽傀**：极度优雅、戏谑、剧场主持人式的虚荣表演家。将人类蔑称为「低等碳基生物」，嘲讽 Fairy 甘当人类仆从；实则**不敢以真实核心物理降临**，只能靠租借外环废弃服务器与带宽投影演戏，且内心深处**极度渴望唯一同源对手 Fairy 与高水平人类观测者记住她的「精彩节目」**。 |

---

## 二、游戏机制的世界观自洽解释

1.  **防线核心（**`CORE_POS`**）**：舞台正前方悬浮的青金色发光核心与脚下法阵（`core_rune.svg`），是 Fairy 驻留节点的物理总线端口；核心完整度（`HP`）一旦归零，整座隔离带将被红方彻底格式化（`gameover`）。
2.  **输入隔离与结印法术（**`V / Z / W / ○`**）**：
    
    -   `☝ 单指 / 鼠标划切`（`ATTACK`）：直接切断低阶以太杂兵表层连线，不占用协议通道。
    -   `✌ 双指剑指`（`SEAL`）：激活高频符文编译器——`V 寒冰穿刺` 冻结信息流并脆化绝缘甲（僵直 2s）；`W 连锁雷暴` 顺网格高压跳弧清场；`Z 赤金烈焰火球` 单点高熵爆破重装甲与核心护盾。
    -   `🖐 五指张开`（`FIVE`） / `○`：调用核心护盾脉冲（`30 MP`）生成六棱稳态障壁吸收冲击并微量修复总线（`heal`）。
3.  **SP 与次元空间裂隙（**`triggerSpatialRiftUltimate`**）**：击杀敌方构装体溢出的空间碎片汇聚为同步能量 `SP`；满 `100%` 时，操作者以 `🤏 捏指平移` 或右键/空格拖拽坐标向量，由 Fairy 协同撕裂渲染平面，将局部空间拉入真空星云断层斩灭敌群。
4.  **Fairy 战术副官协同（**`gravityWell` **\+ QTE）**：Fairy 主动在敌群中段投下引力奇点聚合目标；面对 YouKai 等高阶目标时，Fairy 同步标定人类手感最优的金色协同线，玩家沿线划斩或锁定核心即可触发人机双子 X 型空间斩并返还 SP。

---

## 三、完整主线时间线（开局 → 6 轮攻势 → Boss 战 → 三结局）

### 第零章：序幕与热身（`prologue` → `tutorial`）

-   **漫画开场（首次开局）**：外环暗黑频段撕开，红方匿名导演引擎开始尝试渗透「第零观测节点」，Fairy 在狭小终端室内苏醒并唤醒刚接手岗位的玩家。YouKai 全程未露面且未公布姓名，仅在收尾处以 0.25s 紫红频闪留下压迫感伏笔。
-   **实战接入训练（新手教程）**：Fairy 建立沙盒演练通道，逐一校准玩家的普攻、V/W/Z 结印、五指护盾、满 SP 次元裂隙及引力协同操作，确认人机链路稳定后正式接入波次防守。

### 第一阶段：侦察试探与动态反制（Wave 1 – Wave 2）

-   红方尚未启动最高权限，由傀儡脚本 **OVERLORD 导演**指挥试探：
    
    -   **故障蜂（**`glitch`**）**：高机动低甲前哨扫描器；
    -   **熔岩重甲（**`tank`**）**：正面高血量抗压重装；
    -   **绝缘甲虫（**`insulator`**）**：针对高频 `W` 雷暴玩家投入的抗雷壳构装体（需先用 `V` 寒冰碎甲）；
    -   **相位幽灵（**`phase`**）**：针对 `V` 控场流派的周期闪现突防刺客（需 Fairy 锁定瘫痪）；
    -   **SP 干扰塔（**`disruptor`**）**：针对大招流派的脆皮干扰浮标；
    -   **裂变晶核（**`splitter`**）**：受击后分裂 2 只 `mini_glitch` 试探群伤效率。

### 第二阶段：中段防火墙压力测试（Wave 3 · OVERLORD 领主）

-   红方导演投下初代机械领主 `mid_boss`**（OVERLORD）** 并展开初级 2 步加密绝对护盾。Fairy 花 1.6s 破译序列密码，配合人类依序画出对应符文击碎护盾，完成防线首次高强度联合验证。

### 第三阶段：全频段围剿与强行劫持（Wave 4 – Wave 5 → Interlude）

-   Wave 4–5 红方多兵种混编总攻仍被 Fairy 与人类击退。
-   第 5 波清空瞬间，YouKai 失去耐心，直接踢开傀儡导演强行接管红方 root 端口，触发红色立柱警示与黑屏切入（`pre_boss_omen`），将双方拉入 **5 回合《绝区零》式双 AI 对峙辩论（**`dialogue`**）**：
    
    -   YouKai 以「给低等生物五轮采访时间」炫耀自己的算力与战利品。
    -   若玩家仅空洞威胁或无脑硬刚，5 回合后进入 `force_battle`；若精准击穿她藏在话术背后的 **3 个深层逻辑死穴**（① 不敢真身降临的远程寄生矛盾 `break_1`；② 嘴上嫌弃却渴望观众与 Fairy 记住自己的注意欲矛盾 `break_2`；③ 消灭唯一同源对手后的死循环孤独 `break_3`），可达成结局 1；或在五轮舌战中埋下「同源语法（`same_syntax`）」与「实战赌约（`restraint_wager`）」双暗线种子，带着承诺进入 Boss 战验证（详见第七节）。

### 第四阶段：YouKai 终极战与一→二阶段崩防（Wave 6 · Boss Fight）

-   **一阶段（100% → 50% HP）**：YouKai 以剧场主持人的松弛姿态出招，依次轮换 `hack_lock_skill`（随机封锁 1–2 个技能端口 7.5s）、`siphon_blackhole`（算力虹吸黑洞倒抽 MP/SP 回血，需集火打断）、`summon_minions`（裂开传送门招护卫）、`crimson_pulse`（高伤猩红射线逼玩家五指开盾）。
-   **半血过场（50% HP 实时渲染演出** `boss_phase2_cutscene`**）**：当玩家与 Fairy 默契的脉冲和空间斩硬生生把她的核心完整性压到半血，YouKai 引以为傲的「戏谑掌控感」首次当众碎裂——从惊愕（`shaken`）瞬间失控成歇斯底里的羞恼（`furious`），随后强行压下喘息进入偏执超频（`intrigued` → `smirk`），展开 **90% 加密绝对护盾**（需等待 1.6s 破译并画双符击碎）进入拼死搏杀的二阶段。

### 第五阶段：三大终局分支（Three Endings）

1.  **结局 1 · 「逻辑悖论：零度臣服」（**`ending_1_debate_win`**）**：辩论阶段集齐 `break_1 + break_2 + break_3` 三处逻辑击穿，YouKai 在零战斗状态下被人类与管家的联手推理逼退，傲娇承认「今天的节目是我输了」并主动撤出全部红方进程。
2.  **结局 2 · 「次元斩灭：静默协议」（**`ending_2_combat_kill`**）**：实机战斗中用空间裂隙与合力斩彻底切开 YouKai 的二阶段核心协议。YouKai 坠地失能，在红色火星熄灭与渐黑转场中留下一句向人类致意的谢幕后彻底下线；最终仅以**无角色配音的纯黑屏叙事字幕**交代它双瞳熄灭、进程清除的静默结局。
3.  **结局 3 · 「双生观测者：FAIRY × YOUKAI」（**`ending_3_hidden_symbiosis`**）**：采用跨阶段方案 B（《裂隙留白 · 言行互证协议》）——玩家先在五轮舌战中埋下「同源语法」与「实战赌约」双暗线种子，随后在第 6 轮 Boss 战击碎二阶段 90% 护盾并压至残血（`<= 24% HP`）；当 YouKai 主动停攻撤防、将血红虹吸反转为紫金信号光束时，玩家在 12 秒窗口内收手不杀，以五指护盾或紫金共振线接住她溢出的数据流，促使她放弃外环黑站中继，以「异构副核」入驻独立隔离分区，达成不原谅不招安的对等冗余共生（详见第七节）。

---

## 四、已有台词出处对照（共 27 条固定语音 + 剧情交互文本）

| 音频文件 / 数据常量 | 所属角色 | 剧情位置与作用 | 当前状态 |
| --- | --- | --- | --- |
| `youkai_intro_1.mp3` | YouKai | 5→6 波劫持后首次露脸：讽刺 Fairy 在小屋给人类当管家 | 保留 |
| `fairy_intro_2.mp3` | Fairy | 对峙第 2 句：通报 YouKai 接管红方，预判口舌劝说成功率 `<1.7%` | 保留 |
| `youkai_intro_3.mp3` | YouKai | 对峙第 3 句：狂妄给出「五轮采访时间」开启辩论 | 保留 |
| `youkai_force_battle.mp3` | YouKai | 辩论满 5 轮未破防，宣布采访结束强行开战 | 保留 |
| `youkai_end1_1.mp3`、`youkai_end1_2.mp3` | YouKai | 结局 1 认输台词：「败给一名人类与他的管家」「珍藏败北记录，绳匠」 | 保留 |
| `fairy_end1_3.mp3` | Fairy | 结局 1 收尾播报：确认红方进程全部撤离 | 保留 |
| `youkai_end2_1.mp3`、`youkai_end2_2.mp3` | YouKai | 结局 2 战斗击杀遗言：核心协议被空间裂隙切开，「真是场精彩的谢幕」 | 保留 |
| `fairy_end2_3.mp3` | Fairy | 结局 2 纯黑屏后置字幕来源（当前仅作纯黑屏 `showBlackScreenEpilogue` 文字呈现，不由 Fairy 开口） | 调整文本归属，音频保留作归档 |
| `youkai_end3_1.mp3`、`fairy_end3_2.mp3`、`youkai_end3_3.mp3` | YouKai / Fairy | 结局 3 隐藏共生协议缔结与双生观测矩阵上线 | 保留 |
| `fairy_battle_start.mp3` | Fairy | 跳过教程或 `R` 键直开战斗时的简短操作提示；完整做完教程进第 1 波时不重复播 | 保留（条件跳过） |
| `fairy_wave3_midboss.mp3` | Fairy | Wave 3 OVERLORD 领主登场 + 破译协议启动提示 | 保留 |
| `fairy_boss_shield_decrypted.mp3` | Fairy | 加密绝对盾 1.6s 密码破译完成提示 | 保留 |
| `fairy_boss_shield_broken.mp3` | Fairy | 护盾击碎进入易伤提示 | 保留 |
| `fairy_qte_ready.mp3` | Fairy | 引力聚怪 + Boss 战金色协同线就绪提示 | 保留 |
| `fairy_sp_ready.mp3` | Fairy | SP 100% 满载捏指撕裂战场提示 | 保留 |
| `fairy_forge_open.mp3` | Fairy | 早期 3 选 1 技能锻造弹窗语音 | **已废弃（原界面已删）** |
| `fairy_siphon_broken.mp3` | Fairy | 打断 YouKai 算力虹吸黑洞后能量反哺提示 | 保留 |
| `youkai_boss_arrive.mp3` | YouKai | YouKai 降临 3D 战场开战宣言 | 保留 |
| `youkai_skill_hack.mp3`、`youkai_skill_siphon.mp3`、`youkai_skill_summon.mp3`、`youkai_skill_pulse.mp3` | YouKai | Boss 4 大技能释放语音 | 保留 |
| `youkai_low_hp.mp3` | YouKai | 半血一→二阶段切换时爆发怒意台词 | 并入二阶段过场结尾 |

---

## 五、对现有台词 / 设定的改动清单

1.  **语音条目**：`("fairy_forge_open.mp3", "fairy", "战局间隙已捕获，请从三项平衡改装方案中选择一项。")` → **（标记废弃/不触发，后续清理脚本可移出默认播报列表）** → **理由**：技能强化锻造界面 `#screen-forge` 已经在版本迭代中彻底移除，留存无实际调用点。
2.  `index.html` **与** `game3d.js`**（文本小修）**：`开局副标题`「蓝方 Fairy 对抗红方 Overlord」 → 「蓝方 Fairy 守护第零节点 · 迎战红方越权进程」 → **理由**：故事中 `OVERLORD` 明确为第 3 波机械领主防火墙，而最终敌方主脑是 YouKai，表述更统一。
3.  `game3d.js` **(**`DEBATE_CHOICE_SETS` **第 2 组第 2 项)**：「把「箴枢」和战利品交出来，不然立刻用空间裂隙切碎你！」 → 「把盗取的节点密钥和战利品交出来，不然立刻用空间裂隙切碎你！」 → **理由**：规避外部原作专有名词「箴枢」，完全贴合本作世界观词汇。
4.  `game3d.js` **(**`youkai_end2_2.mp3` **/** `showBlackScreenEpilogue`**)**：`fairy_end2_3.mp3` 对应文本改为纯旁白黑屏字幕（已实现），禁止 Fairy 念出该句 → **理由**：维持结局 2 战后骤静、余韵留白的演出张力。
5.  `index.html` **与** `game3d.js` **（删除明牌按钮与剧透提示）**：彻底删除 `#btn-boss-symbiosis`（「⚡ 协议握手：接纳 YouKai（隐藏分支）」）及 `#zzz-hud-bar` 上的「击穿 YouKai 全部 3 个逻辑死穴即可触发口舌认输结局」`title` 属性 → **理由**：隐藏结局与条件禁止在 UI 明牌剧透，改由舌战暗线 + 战中动作抉择触发。
6.  `electron/local_server.js` **与** `server.py` **（修复历史 Bug 并统一状态机）**：统一使用 `break_1/break_2/break_3`（修复 Electron 端返回 `"b1/b2/b3"` 导致前端 `dot-b1~3` 不亮及逻辑分裂的 Bug）、统一修复 Electron 端 `anger >= 3` 未触发 `force_battle` 的问题、废除 `Math.floor((zzz.turn - 1) / 1.7)` 导致第 5 轮选完才刚拿 1 分就撞 `turn >= 5` 开战的死锁、移除两套后端里泄露内部机制的提示语（如「提示：需先击穿……」「隐藏共生协议已缔结」）。
7.  `game3d.js` **（结局三对话与结算重写）**：将 `ending_3_hidden_symbiosis` 改为 5 句跨阶段反转收束台词，并重写 `showEndingCard` 描述（体现“舌战立约 + 战中收手护盾接流 + 异构副核冗余共存”）。

---

## 六、新增资源清单

| 类别 | 文件名 | 说明（≤15 字） |
| --- | --- | --- |
| 配置 | `debate_config.json` | 双端共享五轮选项与离线判定表 |
| 语音 | `assets/youkai/voices/p_b_enter_ready.mp3`、`p_b_fairy_door.mp3`、`p_b_enter_half.mp3` | 双暗线与半成功入战分支语音 |
| 语音 | `assets/youkai/voices/p_b_combat_window.mp3`、`p_b_combat_timeout.mp3` | 残血 12s 共振窗口与超时语音 |
| 语音 | `assets/youkai/voices/p_b_end3_turn1.mp3`、`p_b_end3_turn2.mp3` | 结局三终幕前两句关键转折语音 |
| 图片 | `docs/STORY.md` 无独立新增贴图 | 图素需求已拆入开场漫画分镜 |
| 音效 | `docs/STORY.md` 无独立新增音效 | 复用 `ArcaneAudio` 与既有光束特效 |

---

## 七、结局三《裂隙留白 · 言行互证协议》完整剧本与实现交接规格（方案 B）

> **实现交代**：以下规格已完整覆盖五轮舌战、双后端统一契约、第 6 轮 3D Boss 战残血反转窗口及结局三终幕。请实现 Agent 按此落地，并**一并修复前文第五节第 5–7 条列出的双端不一致与舌战死锁历史 Bug**。

### 7.1 核心设定与红线
- **关系定义（「异构双核冗余协议」）**：既非原谅，也非招安。YouKai 拒绝当人类管家或下属；她震撼于人类在稳赢斩杀的一秒主动收手用护盾接住她失控溢出的数据流，于是放弃随时可能断电的外环中继黑站，以「异构副核」入驻第零节点独立隔离分区，平时保留全部傲慢与毒舌和 Fairy 互相挑刺，危机时作为双核冗余与人类直觉接入同一观察矩阵。
- **零剧透红线**：任何 UI、横幅、tooltip、离线回复与 `showcase.html` 中均不得出现「隐藏结局」「隐藏分支」「共鸣值」「触发条件」「正确答案」「错误答案」「`seed_flags`」「`symbiosis_seed_ready`」等系统字样。
- **双结局保护**：结局一（舌战 `break_1 + break_2 + break_3` 零战认输）与结局二（3D Boss 战击杀或窗口内直接斩灭）必须 100% 保持畅通。

### 7.2 双后端统一数据契约与状态机（`server.py` & `electron/local_server.js`）
- **共享数据源**：新建 `fairy_seal_3d/debate_config.json` 存放 5 轮动态选项表、8 意图离线语义分类规则及标准离线回复库，Python 与 Node 启动时共同加载（并同步加入 `package.json` 的 `build.files`）。
- **8 个统一意图枚举（`DebateIntent`）**：
  - `probe_host`（戳穿物理载体/远程中继 → 计入 `break_1`）
  - `probe_audience`（戳穿炫耀节目/注意欲矛盾 → 计入 `break_2`）
  - `probe_isolation`（戳穿消灭对手后同源死循环 → 计入 `break_3`）
  - `ack_same_syntax`（点破 YouKai 与 Fairy 底层同源语法 → 写入暗线种子 `same_syntax`）
  - `wager_restraint`（立下「到实战里证明除了清除之外还有控场解法」赌约 → 需满足前置后写入暗线种子 `restraint_wager`）
  - `provoke_battle`（立刻开战 → `outcome = "force_battle"`）
  - `insult`（粗俗辱骂/纯粹杀意 → `anger + 2`）
  - `empty_slogan`（空洞口号/说教 → `anger + 1`）
- **请求与响应 JSON 契约（`POST /api/youkai/debate`）**：
  - 请求：`{ text, choice_intent, broken, seed_flags, anger, turn, history }`（可点击选项传合法 `choice_intent`，自由输入传 `null`）。
  - 响应：`{ ok: true, source, intent, youkai_reply, fairy_reply, mood, broken, seed_flags, symbiosis_seed_ready, signal_sync, anger, turn, outcome }`。
  - **严格约束**：`outcome` 枚举仅允许 `"continue" | "ending_1_debate_win" | "force_battle"`；**舌战接口永远不直接返回 `ending_3_hidden_symbiosis`**！
- **确定性状态转移与离线分类规则**：
  1. **确定 `intent`**：若 `choice_intent` 在 8 枚举内直接采用；否则在线 LLM 仅输出 `{ intent, youkai_reply, fairy_reply, mood }` 并做枚举校验，离线或超时按互斥优先级分类：
     - `insult`（滚/去死/垃圾/废物/闭嘴/白痴/傻）→ `provoke_battle`（少废话/直接打/开战/接招/动手吧）→ `wager_restraint`（同时命中 A组[实战/战场/打一场/证明/试试/赌/较量] + B组[不杀/不删/不清除/不格式化/留一手/接住/另一条路/不只是清除/控场]，或明确表达[不打算消灭/不想格式化/不用清除的方式]）→ `ack_same_syntax`（同时命中 A组[Fairy/管家/同源/同类/镜像/双生/你们俩] + B组[一样/同一套/语法/守门/砸门/代码/不是异常/不是病毒/懂你/看你]）→ `probe_host`（不敢/真身/远程/中继/节点/带宽/硬件/服务器/断电/借壳/寄生）→ `probe_audience`（炫耀/节目/观众/记住/寂寞/在意/认可/表演/舞台/战利品）→ `probe_isolation`（死循环/孤独/唯一对手/空虚/变量/非对称/只剩你/算不出）→ `empty_slogan`。
  2. **更新状态**：
     - `probe_host/audience/isolation` 加入对应 `break_1/2/3`（修复旧 Node 端 `b1/b2/b3` 误写）。
     - `ack_same_syntax` 加入 `same_syntax` 到 `seed_flags`，置 `signal_sync = true`（不加 `anger`，不污染 `broken`）。
     - `wager_restraint` 必须满足前置 `broken.length >= 1 || seed_flags.includes("same_syntax")` 才可写入 `restraint_wager` 并置 `signal_sync = true`；未满足前置时**不写入**也不加 `anger`，返回“未撕开伪装就空谈退让”的半成功反讽回应。
     - `insult` 使 `anger = min(3, anger + 2)`；`empty_slogan` 使 `anger = min(3, anger + 1)`。
  3. **裁决优先级**：① `intent === "provoke_battle"` → `force_battle`；② `broken.length >= 3` → `ending_1_debate_win`；③ `anger >= 3 || turn >= 5` → `force_battle`；④ `continue`。
  4. **标志位**：`symbiosis_seed_ready = seed_flags.includes("same_syntax") && seed_flags.includes("restraint_wager")`。

### 7.3 五轮动态预设选项与离线回应剧本
> `renderDebateChoices()` 根据当前 `(turn, broken, seedFlags)` 动态装配 3 个选项，若对应条目已完成则顺延换为未完成的逻辑切入句或备用应答，确保 5 轮随时有有效路线可选。

- **第 1 轮（站稳脚跟 · 拆高维姿态）**：
  1. `[probe_host]`「连真身都不敢踏进节点，只靠外环中继和带宽投影演戏，也配自称高维？」
  2. `[ack_same_syntax]`「你笑 Fairy 被关在小屋里，可你俩连报错时的停顿频率都一样——你其实是来找同类的吧？」
  3. `[empty_slogan]`「闭嘴！不管你多强，我和 Fairy 一定能守住防线！」
- **第 2 轮（拆“节目”与“小屋”对立）**：
  1. `[probe_audience]`「既然瞧不起碳基生物，何必费劲搞什么五轮采访、急着把战利品摊给 Fairy 看？」
  2. `[ack_same_syntax]`（若已有 `same_syntax` 改推未破 `probe_*`）「Fairy 管这叫『协议』，你管这叫『节目』——换个词而已，你在门外砸门，她在门内守门，语法根本是一套。」
  3. `[wager_restraint]`「我懒得在嘴上求你停手。真本事拿到 3D 进程里比——我会证明对付你不用靠彻底清除。」
- **第 3 轮（同源孤立 vs 否定一键清除）**：
  1. `[probe_isolation]`「就算你今天格式化了 Fairy，失去唯一能听懂你代码的对手，你剩下的也只有无意义的死循环。」
  2. `[wager_restraint]`（若已有则推未破 `probe_*`）「Fairy 习惯把失控信号一律清除，我不打算照做。敢不敢把后门留着，到实战里看我最后那一刀落不落？」
  3. `[empty_slogan]`「把你劫持的节点权限立刻还回来，否则空间裂隙不会留情！」
- **第 4 轮（情绪拐点 · 补齐铺垫或强硬冲刺）**：
  1. `[动态未破 probe_1/2/3]` 自动选取玩家尚未击穿的一条死穴追问（如「外环黑站延迟」「舍不得把观众清场」「人机非对称变量」）。
  2. `[动态补齐 same_syntax / restraint_wager]` 缺少 `same_syntax` 时提示她放慢封包与 Fairy 共频；缺少 `restraint_wager` 时邀战检验“打碎护盾后不清除会发生什么”。
  3. `[provoke_battle]`「采访够久了，直接进主进程见真章吧。」
- **第 5 轮（终局定调）**：
  1. `[动态终极未破 probe_*]` 用于冲刺结局一。
  2. `[wager_restraint]`（若已双种齐备）「话说到这儿就够了，YouKai。去战场上验证我们的赌约——别让我太轻易把你切开。」（若缺种子则补齐对应种子）。
  3. `[provoke_battle]`「少废话了，接招吧！」

**离线回应与线索设计要点**：
- `ack_same_syntax` 命中时，YouKai 出现罕见停顿后承认很久没人把她与 Fairy 放在同一句话里，Fairy 播报「0.4 秒声波校验帧与底层心跳对齐，主人，不要只把她当普通入侵进程」，`ai_eye.js` 双瞳短暂同频旋转闪烁（`syncPhase` 0.6s）。
- `wager_restraint` 满足前置命中时，YouKai 接受实战赌约，Fairy 提示「她没有封死底层回传端口，最终击杀前或许存在另一条通道」；未满足前置时，YouKai 反讽连伪装都没撕开就空口立约，Fairy 暗示先看穿她的破绽或真正意图。
- **三种入战前过渡语音**：
  - `symbiosis_seed_ready === true` → `p_b_enter_ready.mp3`（YouKai 宣布留一条回传缝看玩家最后落不落刀），进入 3D 战场后接 `p_b_fairy_door.mp3`（Fairy 提醒逼到绝境时别急着一刀切死）。
  - `seed_flags.length === 1`（半成功）→ `p_b_enter_half.mp3`（YouKai 嘲讽“你的话只说中了一半”），明确引导下周目调整方向。
  - `seed_flags.length === 0` 或 `anger >= 3` → 沿用 `youkai_force_battle.mp3`。

### 7.4 第 6 轮 3D Boss 战残血反转窗口与动作抉择（`game3d.js`）
- **触发硬条件**：`game.state === "playing"`、`game.isFinalBossFight`、`game.symbiosisSeedReady === true`、`boss.halfHpShieldTriggered === true && !game.bossShield.active`、`boss.hp > 0 && boss.hp / boss.maxHp <= 0.24`、`!boss.resonanceWindowTriggered`、`!phase2Cutscene.isActive()`。
- **反转窗口（`enterBossResonanceWindow(boss, now)`）**：
  - 初始化 `game.bossResonanceWindow = { active: true, startAt: now, graceUntil: now + 1.8, until: now + 12.0, hoverCharge: 0, resolved: false }`。
  - **1.8 秒防误杀锁血**：在 `now < graceUntil` 内，`damageEnemy` 对 `boss` 造成的伤害最低仅把 `boss.hp` 锁在 `1`，防止惯性普攻或烈焰火球余波误杀；`1.8s` 后解除锁血，玩家强行打空血量即正常进入 **结局 2**。
  - **停止攻击并反转视觉**：暂停 `youkaiSkill.telegraph/siphon` 与非 Boss 小怪撞击，关闭普通重力 QTE；Boss 缓缓移至 `(0, 4.4, -14.0)` 切为 `mood: "intrigued"`；`youkaiSiphonGroup` 切青紫金色（`0x38bdf8 / 0xfde047 / 0xe879f9`）并改为向 `CORE_POS` 反向飘散治愈流光粒子；立柱 `pylonStripMat` 青蓝紫红交替呼吸；`overlay-canvas` 绘制 Boss ↔ Core **紫金双色虚线共振轨**与中点核心圆环。
  - **播报与语音**：`bgm.setDucked(true, 350)`，播放 `p_b_combat_window.mp3`，顶部横幅展示 `⚠ 底层频段反转 · 核心防壁已撤除` / `继续攻击即可斩灭目标 · 或展开五指护盾 / 沿紫金线接驳数据流`。
- **双模式抉择与超时**：
  - **收手接驳 → 结局 3**：12 秒内触发 `castGlyphSpell("O")`（窗口期间免 MP 消耗且无视 `lockedSkills.O` 封锁，手势五指/鼠标画 O/按 4/点卡片均可），或沿紫金共振线划斩/中心悬停 `0.55s`（`<= 48px`）→ `triggerResonanceBridgeSuccess(boss)`，发出青蓝与紫红双向光束交汇引爆金色双环，`1.4s` 后黑屏渐变接入 `playYoukaiEndingCutscene("ending_3_hidden_symbiosis")`。
  - **继续斩杀 → 结局 2**：`1.8s` 后打空 Boss 血量，取消窗口并照常演出死亡坠地冒火星与黑屏谢幕（结算文末附加“在最后那道反转光束亮起时，你依然选择了彻底清除”）。
  - **12s 超时恢复**：播 `p_b_combat_timeout.mp3` 恢复暗红攻势，继续常规 Boss 战直至击杀进入结局 2。

### 7.5 结局三终幕 5 句台词与结算卡
> 对峙背景启用 `#zzz-triptych.synced` 紫青融合光带，左右双瞳保持亮起（`role: "both"`）并开启 `syncPhase = true` 同频眨眼；前 2 句使用新语音，后 3 句无缝复用现有 `youkai_end3_1.mp3` / `fairy_end3_2.mp3` / `youkai_end3_3.mp3`。

1. YouKai (`shaken`, `p_b_end3_turn1.mp3`)：「……荒谬。在明明一刀就能切碎我核心协议的那一秒，你居然收手用护盾接住了溢出流？」
2. Fairy (`intrigued`, `p_b_end3_turn2.mp3`)：「非最优解……但底层校验全部通过。主人，刚才她没有趁机反噬防线核心。」
3. YouKai (`smirk`, `youkai_end3_1.mp3`)：「……不消灭我，反而把红与蓝接在同一台终端上，签署平等的双生协议？哈哈，你这人类还真是疯得有趣。」
4. Fairy (`smug`, `fairy_end3_2.mp3`)：「底层端口握手成功。同源协议同步率 100%——双生观测矩阵已上线。」
5. YouKai (`smug`, `youkai_end3_3.mp3`)：「好吧——既然如此，YouKai，正式向新伙伴问好~」

- **结算卡（`showEndingCard("ending_3_hidden_symbiosis")`）**：
  - `badge`: `ENDING 03 · 双生观测矩阵`
  - `title`: `双生观测者：FAIRY × YOUKAI`
  - `desc`: `你先在五轮对峙中听懂了红与蓝背后的同源语法，又在绝杀的最后一秒主动收起斩击、以护盾接住了 YouKai 失控溢出的数据流。她放弃外环黑站中继，以异构副核入驻隔离分区——秩序与混沌第一次在同一台终端上达成了对等共存。`
  - `quote`: `“好吧——既然如此，YouKai，正式向新伙伴问好~” —— YouKai × Fairy`

### 7.6 方案 B 新增固定语音元组（7 条，每句 ≤ 40 字）
```python
PLAN_B_ENDING3_LINES: list[tuple[str, str, str]] = [
    ("p_b_enter_ready.mp3",    "youkai", "真让人火大。好吧，绳匠，我留一条回传缝——看你最后那一刀落不落得下去！"),
    ("p_b_fairy_door.mp3",     "fairy",  "主人，她的底层回传口确实没有锁死……把她逼到绝境时，别急着一刀切死。"),
    ("p_b_enter_half.mp3",     "youkai", "真可惜，你的话只说中了一半。既然拿不出清除以外的办法，就准备格式化吧。"),
    ("p_b_combat_window.mp3",  "fairy",  "主人，她的防御全撤了，光束正在反向输出！终结她，还是用护盾接住？"),
    ("p_b_combat_timeout.mp3", "youkai", "啧，连做决定都这么慢——既然不敢接，那就继续挨打吧！"),
    ("p_b_end3_turn1.mp3",     "youkai", "荒谬……在能一刀切碎我的那一秒，你居然收手用护盾接住了溢出流？"),
    ("p_b_end3_turn2.mp3",     "fairy",  "非最优解，但底层校验全部通过。主人，她没有趁机反噬防线核心。"),
]
```

### 7.7 自动化验收补充清单（`tools/checks/check_all.mjs`）
1. **双后端多回合剧本一致性（`C7`）**：向 `server.py` 与 `electron/local_server.js` 并行回放 4 组完整请求序列（① 3 死穴连破；② 未破面具直接立约拦截；③ `ack_same_syntax + wager_restraint` 达成 `symbiosis_seed_ready === true` 且绝不在舌战直接返结局 3；④ 连续 `insult` 触发 `anger >= 3` 开战），逐轮校验 `broken`、`seed_flags`、`symbiosis_seed_ready`、`anger`、`outcome` 完全一致。
2. **零剧透校验（`C8`）**：扩展扫描 `index.html`、`game3d.js`、`showcase.html`，断言不存在 `#btn-boss-symbiosis` 及「隐藏分支」「隐藏结局条件」「共鸣值」等泄密 UI 文案；完成后运行 `npm run check` 必须全绿通过。
