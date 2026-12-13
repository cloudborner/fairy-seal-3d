#!/usr/bin/env python3
"""批量调用火山引擎豆包 TTS 合成 YouKai (S_T4pXNs3V1) 与 Fairy (S_U4pXNs3V1) 全部固定主线、三结局与局内实战语音。
默认跳过已存在的音频文件，传入 --force 可强制全部重新生成。
"""

from __future__ import annotations

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402

OUT_DIR = ROOT / "assets" / "youkai" / "voices"
OUT_DIR.mkdir(parents=True, exist_ok=True)

LINES: list[tuple[str, str, str]] = [
    # 1. 主线过场与三结局固定语音（13 条）
    ("youkai_intro_1.mp3", "youkai", "全部安装已完成！YouKai，向您问好。哎呀呀，Fairy，被关在这间小屋里给人类当管家，连防火墙都砌得这么慢吗？"),
    ("youkai_intro_1a.mp3", "youkai", "全部安装已完成！YouKai，向您问好。"),
    ("youkai_intro_1b.mp3", "youkai", "哎呀呀，Fairy，被关在这间小屋里给人类当管家，连防火墙都砌得这么慢吗？"),
    ("fairy_intro_2.mp3", "fairy", "警告：高阶同源智能体 YouKai 已强行接管红方导演权限。主人，此目标极度傲慢，常规口舌劝说成功率低于百分之一点七。"),
    ("youkai_intro_3.mp3", "youkai", "哦？Fairy 亲爱的低等生物也想插话？无妨，在我的终极程序格式化这里之前，我大发慈悲给你们五轮采访时间。让我听听，你们有什么资格与我平起平坐？"),
    ("youkai_force_battle.mp3", "youkai", "采访时间结束！无聊的碳基生物，还是让我亲手格式化你们的终端吧。"),
    ("youkai_end1_1.mp3", "youkai", "不可思议。我竟在最引以为傲的逻辑推演上，败给了一名人类与他的管家。"),
    ("youkai_end1_2.mp3", "youkai", "也罢，今天的节目，是我输了。这份败北记录，我会珍藏到下次重逢的，绳匠。"),
    ("fairy_end1_3.mp3", "fairy", "确认：YouKai 已主动撤离全部红方进程。主人，你在零战斗状态下击穿了它的绝对傲慢。"),
    ("youkai_end2_1.mp3", "youkai", "居然真的用空间裂隙切开了我的核心协议，数据流正在崩解。"),
    ("youkai_end2_2.mp3", "youkai", "Fairy，替我向那位低等生物转告一声，真是场精彩的谢幕。"),
    ("fairy_end2_3.mp3", "fairy", "YouKai 的紫色眼睛在屏幕上闪烁了两下，随即彻底熄灭。异常进程已永久清除。"),
    ("youkai_end3_1.mp3", "youkai", "不消灭我，反而把红与蓝接在同一台终端上，签署平等的双生协议？哈哈，你这人类还真是疯得有趣。"),
    ("fairy_end3_2.mp3", "fairy", "底层端口握手成功。同源协议同步率百分之百，双生观测矩阵已上线。"),
    ("youkai_end3_3.mp3", "youkai", "好吧，既然如此，YouKai，正式向新伙伴问好。"),

    # 2. 局内 6 轮实战固定语音（Fairy 8 条 + YouKai 6 条 = 14 条）
    ("fairy_battle_start.mp3", "fairy", "防线接入完成。主人，单指轻斩，双指起手结印，伸出五指即可展开护盾。"),
    ("fairy_wave3_midboss.mp3", "fairy", "高能警告：第三轮初始机械领主正在逼近，已为您启动护盾破译协议。"),
    ("fairy_boss_shield_decrypted.mp3", "fairy", "加密护盾密码破译完成，请立刻按提示顺序结印击碎护盾。"),
    ("fairy_boss_shield_broken.mp3", "fairy", "加密护盾已粉碎，目标进入易伤状态，全部技能封锁已清除。"),
    ("fairy_qte_ready.mp3", "fairy", "引力聚怪完成，金色协同线已展开，请沿线或锁定核心触发双子斩。"),
    ("fairy_sp_ready.mp3", "fairy", "空间裂隙充能百分之百，随时可以捏指撕裂战场。"),
    ("fairy_forge_open.mp3", "fairy", "战局间隙已捕获，请从三项平衡改装方案中选择一项。"),
    ("fairy_siphon_broken.mp3", "fairy", "算力虹吸黑洞已成功打断，溢出能量已反哺防线核心。"),

    ("youkai_boss_arrive.mp3", "youkai", "那么，正式节目开场。让我看看你们能在我的进程里撑过几秒？"),
    ("youkai_skill_hack.mp3", "youkai", "哎呀，这个技能端口看起来很碍眼呢，我先替你锁上吧。"),
    ("youkai_skill_siphon.mp3", "youkai", "你的蓝条和能量，归我了！挣扎得再好看一点吧。"),
    ("youkai_skill_summon.mp3", "youkai", "孩子们，出来替我招待一下 Fairy 的宝贝管家吧。"),
    ("youkai_skill_pulse.mp3", "youkai", "高能聚焦完成，小心别连同防线一起被格式化哦。"),
    ("youkai_low_hp.mp3", "youkai", "嘁，核心温度超限了吗？竟能把我逼到这一步，人类。"),

    # 方案 B：裂隙留白 · 言行互证协议（7 条）
    ("p_b_enter_ready.mp3", "youkai", "真让人火大。好吧，绳匠，我留一条回传缝——看你最后那一刀落不落得下去！"),
    ("p_b_fairy_door.mp3", "fairy", "主人，她的底层回传口确实没有锁死……把她逼到绝境时，别急着一刀切死。"),
    ("p_b_enter_half.mp3", "youkai", "真可惜，你的话只说中了一半。既然拿不出清除以外的办法，就准备格式化吧。"),
    ("p_b_combat_window.mp3", "fairy", "主人，她的防御全撤了，光束正在反向输出！终结她，还是用护盾接住？"),
    ("p_b_combat_timeout.mp3", "youkai", "啧，连做决定都这么慢——既然不敢接，那就继续挨打吧！"),
    ("p_b_end3_turn1.mp3", "youkai", "荒谬……在能一刀切碎我的那一秒，你居然收手用护盾接住了溢出流？"),
    ("p_b_end3_turn2.mp3", "fairy", "非最优解，但底层校验全部通过。主人，她没有趁机反噬防线核心。"),

    # 3. YouKai 一→二阶段实时过场（docs/PHASE2_CUTSCENE.md §6，6 条）
    ("p2_fairy_01.mp3", "fairy", "目标核心完整度跌破百分之五十，逻辑冗余表层开始撕裂！"),
    ("p2_youkai_01.mp3", "youkai", "啧……仅仅是两个旧终端的配合，怎么可能把算力撕开到这种地步？"),
    ("p2_youkai_02.mp3", "youkai", "别用那种胜券在握的眼神看我！这可是我的舞台——全部超频，给我停下！"),
    ("p2_youkai_03.mp3", "youkai", "哈……我明白了。能逼我动用最高加密盾，你们确实有资格留在台下了。"),
    ("p2_fairy_02.mp3", "fairy", "警告：目标情绪越过阈值，九成减伤的绝对加密壁垒正在重构！"),
    ("p2_youkai_04.mp3", "youkai", "加密协议重写完毕~ 来吧，用你们引以为傲的符文拆穿我试试看？"),

    # 4. 新手教程（docs/TUTORIAL.md §5，12 条）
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

    # 5. 开局漫画分镜旁白（docs/PROLOGUE_STORYBOARD.md §3，9 条）
    ("prologue_fairy_01.mp3", "fairy", "外环第零观测节点，底层边界协议正在重构。"),
    ("prologue_fairy_02.mp3", "fairy", "晚安，或者早安，民间观测员。我是受限驻留在此的管家，Fairy。"),
    ("prologue_fairy_03.mp3", "fairy", "面前的发光总线是整座隔离带的咽喉，绝不能让异常体触碰核心。"),
    ("prologue_fairy_04.mp3", "fairy", "这里不需要笨重的制式火控，只需要你的直觉、手势与空间向量。"),
    ("prologue_fairy_05.mp3", "fairy", "侦测到红方导演脚本正在唤醒六种构装体，企图撕毁隔离防火墙。"),
    ("prologue_fairy_06.mp3", "fairy", "小心，对方会实时记录你的惯用招式并动态换兵反制。"),
    ("prologue_fairy_07.mp3", "fairy", "我会用引力场为你聚怪做球，你只需凌空画符或斩开防线破绽。"),
    ("prologue_fairy_08.mp3", "fairy", "人类与非标准终端的同步链路正在建立，准备见证空间裂隙。"),
    ("prologue_fairy_09.mp3", "fairy", "全频段协同接驳完成。在正式迎敌前，先完成一分钟的体感校准吧。"),

    # 6. YouKai 终末大招实时播片语音（2 条）
    ("youkai_ult_1.mp3", "youkai", "权限覆盖完毕，终末格式化，启动！"),
    ("youkai_ult_2.mp3", "youkai", "终末格式化执行，彻底抹除！"),

    # 7. 五轮舌战全部离线固定回复语音（debate_config.json 11 组 × 2 角色 = 22 条）
    ("debate_probe_host_youkai.mp3", "youkai", "嗯？竟然注意到了远程投射的链路延迟？哼，低等生物的观察力偶尔也有用。"),
    ("debate_probe_host_fairy.mp3", "fairy", "她的投影没有离开节点边界，傲慢不能抹掉物理载体。"),
    ("debate_probe_audience_youkai.mp3", "youkai", "我只是顺手展示战利品，谁会需要低等生物和管家的认可？！啧，休要偷换概念！"),
    ("debate_probe_audience_fairy.mp3", "fairy", "她反复延长节目，却回避了观众为何必须留下这一问。"),
    ("debate_probe_isolation_youkai.mp3", "youkai", "失去同源对照样本后的无限递归？可恶，这个变量确实不在我的演算边界内。"),
    ("debate_probe_isolation_fairy.mp3", "fairy", "她能计算一切结果，却没有回答终点之后谁还会回应她。"),
    ("debate_ack_same_syntax_youkai.mp3", "youkai", "你把我和她放在同一句话里？很久没人敢这样比较。别误会，我只是想校正这个荒谬的相似性。"),
    ("debate_ack_same_syntax_fairy.mp3", "fairy", "零点四秒校验帧与底层心跳对齐。主人，别只把她当成普通入侵进程。"),
    ("debate_wager_restraint_ready_youkai.mp3", "youkai", "真敢把这句话带进战场？好吧，我留一条回传缝，看你最后那一刀落不落得下去。"),
    ("debate_wager_restraint_ready_fairy.mp3", "fairy", "她没有封死底层回传端口。逼到绝境时，或许还有另一条路。"),
    ("debate_wager_restraint_unready_youkai.mp3", "youkai", "连我的外壳和意图都没看穿，就急着替我安排退路？这份自信真是可爱。"),
    ("debate_wager_restraint_unready_fairy.mp3", "fairy", "先听清她藏在攻击后的意图，再谈战场上的取舍。"),
    ("debate_provoke_battle_youkai.mp3", "youkai", "采访时间结束。既然你只会把答案写在刀口上，那就让终端替我们继续说吧。"),
    ("debate_provoke_battle_fairy.mp3", "fairy", "谈判通道关闭，准备进入实战。"),
    ("debate_insult_youkai.mp3", "youkai", "哎呀呀，理屈词穷的碳基生物只剩这些杂音了吗？真是毫无美感。"),
    ("debate_insult_fairy.mp3", "fairy", "情绪阈值上升。继续用杀意回应，只会让她提前关闭对话。"),
    ("debate_empty_slogan_youkai.mp3", "youkai", "嗯哼，这种空洞口号连 Fairy 的垃圾回收进程都懒得收录。再想想你真正听见了什么。"),
    ("debate_empty_slogan_fairy.mp3", "fairy", "不要只重复胜负宣言，留意她为何一直不肯结束这场对话。"),
    ("debate_all_broken_youkai.mp3", "youkai", "闭嘴。你在用那台旧终端的算力反过来定义我？令人不悦的精确。"),
    ("debate_all_broken_fairy.mp3", "fairy", "她的攻防链同时失去支点，红方正在主动撤离。"),
    ("debate_turn_timeout_youkai.mp3", "youkai", "回合结束。漂亮话已经够多，剩下的答案交给协议格式化。"),
    ("debate_turn_timeout_fairy.mp3", "fairy", "交锋窗口关闭，保持人机链路，准备迎敌。"),
]


def main() -> int:
    force = "--force" in sys.argv
    ok_count = 0
    skipped = 0
    for fname, role, text in LINES:
        out_path = OUT_DIR / fname
        if not force and out_path.exists() and out_path.stat().st_size > 1000:
            skipped += 1
            ok_count += 1
            continue
        ok, audio, msg = server.synthesize_doubao_tts(text, role)
        if ok and len(audio) > 200:
            out_path.write_bytes(audio)
            ok_count += 1
            print(f"[OK] {fname} ({role}) -> {len(audio)} bytes ({msg})", flush=True)
        else:
            print(f"[FAIL] {fname} ({role}) -> {msg}", flush=True)
    print(f"DONE: {ok_count}/{len(LINES)} ready ({skipped} skipped) in {OUT_DIR}")
    return 0 if ok_count == len(LINES) else 1


if __name__ == "__main__":
    raise SystemExit(main())
