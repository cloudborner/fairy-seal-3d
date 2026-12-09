#!/usr/bin/env python3
"""
为 60 秒宣传动画 PV 生成全套音频资产：
1. 调用火山云 Fairy 复刻音色 (S_U4pXNs3V1) 合成 4 条无剧透旁白 MP3；
2. 用 numpy 多轨立体声 DSP 合成 60.0 秒精准踩点赛博奥术原声配乐 pv_bgm_60s.mp3：
   - 00:00~00:08 秩序开场：空灵晶澈合成器铺底 + 清脆琶音
   - 00:08~00:20 结印演示：128 BPM 电子底鼓 + 节奏贝斯 + 科技律动
   - 00:20~00:34 怪物与协同：全轨电子摇滚铺陈 + 00:31 极短暂异变杂讯伏笔
   - 00:34~00:46 空间裂隙高潮：重低音 Drop + 宏大 Supersaw 和弦 + 00:40.5 空间撕裂超低频冲击
   - 00:46~00:48.3 假片尾收束：温暖和弦渐弱
   - 00:48.3~00:49.3 突发信号劫持：磁带骤停 + 刺耳 CRT 故障静电噪音
   - 00:49.3~01:00.0 邪恶 YouKai 压轴：深渊次低音 Drone + 诡异心跳脉动 + 不协和三全音钟声 + 00:59.6 电视关机脆响
"""

from __future__ import annotations

import math
import pathlib
import subprocess
import sys
import wave

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402

OUT_DIR = ROOT / "assets" / "youkai" / "voices"
OUT_DIR.mkdir(parents=True, exist_ok=True)

FAIRY_PV_LINES = [
    ("pv_fairy_1_open.mp3", "终端连接稳定。您好，指挥官。欢迎接入，Fairy 结印防线。"),
    ("pv_fairy_2_cast.mp3", "单手凌空一笔结印，即可唤出寒冰、陨星、雷暴与六棱护盾，并支持纯手势与纯鼠标一键切换。"),
    ("pv_fairy_3_coop.mp3", "监测到敌方编队正在实时学习您的战术习惯。别担心，我将为您提供引力聚怪、破盾破译与技能锻造协同。"),
    ("pv_fairy_4_fakeout.mp3", "防线校准完成。随时准备与您并肩作战。"),
]


def midi_to_hz(m: float) -> float:
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def add_stereo(buf_l: np.ndarray, buf_r: np.ndarray, start_s: float, sig_l: np.ndarray, sig_r: np.ndarray, sr: int) -> None:
    i0 = int(start_s * sr)
    if i0 >= len(buf_l):
        return
    i1 = min(len(buf_l), i0 + len(sig_l))
    n = i1 - i0
    if n > 0:
        buf_l[i0:i1] += sig_l[:n]
        buf_r[i0:i1] += sig_r[:n]


def synth_kick(sr: int, dur: float = 0.24, punch: float = 1.0) -> np.ndarray:
    n = int(sr * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    freq = 44.0 + 135.0 * np.exp(-t * 28.0)
    phase = 2.0 * np.pi * np.cumsum(freq) / sr
    env = np.exp(-t * 14.0) * (1.0 - np.exp(-t * 400.0))
    click = np.sin(2.0 * np.pi * 1800.0 * t) * np.exp(-t * 160.0) * 0.25
    return np.tanh((np.sin(phase) * env + click) * 1.45) * 0.55 * punch


def synth_snare(sr: int, rng: np.random.Generator, dur: float = 0.19) -> np.ndarray:
    n = int(sr * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    noise = rng.normal(0, 1, n)
    # 简易高通突出拍手清脆感
    hp = noise - np.convolve(noise, np.ones(11) / 11.0, mode="same")
    body = np.sin(2.0 * np.pi * (190.0 * np.exp(-t * 10.0)) * t) * np.exp(-t * 24.0)
    env = np.exp(-t * 17.0)
    return (hp * env * 0.32 + body * 0.28)


def synth_hat(sr: int, rng: np.random.Generator, dur: float = 0.055, open_hat: bool = False) -> np.ndarray:
    if open_hat:
        dur = 0.18
    n = int(sr * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    noise = rng.normal(0, 1, n)
    hp = noise - np.convolve(noise, np.ones(7) / 7.0, mode="same")
    env = np.exp(-t * (14.0 if open_hat else 68.0))
    return hp * env * (0.14 if open_hat else 0.11)


def synth_pluck(sr: int, freq: float, dur: float = 0.24, amp: float = 0.16) -> tuple[np.ndarray, np.ndarray]:
    n = int(sr * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    # 双失谐锯齿模拟赛博水晶合成器
    s1 = 2.0 * ((t * freq) % 1.0) - 1.0
    s2 = 2.0 * ((t * freq * 1.005) % 1.0) - 1.0
    s3 = np.sin(2.0 * np.pi * freq * 2.0 * t) * 0.35
    env = np.exp(-t * 11.5) * (1.0 - np.exp(-t * 280.0))
    # 柔和低通平滑毛刺
    k = np.ones(7) / 7.0
    l_sig = np.convolve((s1 + s3) * env, k, mode="same") * amp
    r_sig = np.convolve((s2 + s3) * env, k, mode="same") * amp
    return l_sig, r_sig


def synth_pad_chord(sr: int, midis: list[float], dur: float, amp: float = 0.14, bright: float = 0.5) -> tuple[np.ndarray, np.ndarray]:
    n = int(sr * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    out_l = np.zeros(n)
    out_r = np.zeros(n)
    atk = np.minimum(1.0, t / 0.18)
    rel = np.minimum(1.0, (dur - t) / 0.25)
    env = atk * rel
    for idx, m in enumerate(midis):
        f = midi_to_hz(m)
        det = 1.004 if idx % 2 == 0 else 0.996
        w_l = np.sin(2.0 * np.pi * f * t) + bright * 0.35 * np.sin(2.0 * np.pi * f * 2.0 * t) + bright * 0.18 * np.sin(2.0 * np.pi * f * 3.0 * t)
        w_r = np.sin(2.0 * np.pi * f * det * t + 0.6) + bright * 0.35 * np.sin(2.0 * np.pi * f * 2.0 * det * t)
        out_l += w_l
        out_r += w_r
    norm = max(1.0, len(midis))
    return (out_l / norm) * env * amp, (out_r / norm) * env * amp


def compose_bgm_60s(out_mp3: pathlib.Path) -> None:
    sr = 44100
    total_dur = 60.0
    n_total = int(sr * total_dur)
    left = np.zeros(n_total, dtype=np.float64)
    right = np.zeros(n_total, dtype=np.float64)
    rng = np.random.default_rng(2026)

    bpm = 128.0
    beat = 60.0 / bpm  # 0.46875 s
    step16 = beat / 4.0

    # D 小调赛博奥术和声进行：Dm9 -> Bbmaj7 -> C6 -> Am7 (每和弦 4 拍 = 1.875s)
    chords = [
        ([50, 57, 60, 64, 65], 38),  # Dm9
        ([46, 53, 57, 62, 65], 34),  # Bbmaj7
        ([48, 55, 60, 64, 67], 36),  # C
        ([45, 52, 57, 60, 64], 33),  # Am7
    ]

    # 1. 前 48.3 秒：优雅蓝调开场 -> 燃向电音战斗 -> 00:34 高潮 Drop -> 00:46 温暖假尾声
    bar_dur = beat * 4.0
    bar_idx = 0
    t_bar = 0.0
    while t_bar < 48.0:
        notes, bass_midi = chords[bar_idx % len(chords)]
        seg_dur = min(bar_dur, 48.3 - t_bar)
        if t_bar < 8.0:
            bright, pad_amp = 0.25, 0.16
        elif t_bar < 20.0:
            bright, pad_amp = 0.45, 0.17
        elif t_bar < 34.0:
            bright, pad_amp = 0.65, 0.20
        elif t_bar < 46.0:
            bright, pad_amp = 0.95, 0.26  # 高潮满编 Supersaw
        else:
            bright, pad_amp = 0.25, 0.15  # 假片尾收束
        pl, pr = synth_pad_chord(sr, notes, seg_dur + 0.12, amp=pad_amp, bright=bright)
        add_stereo(left, right, t_bar, pl, pr, sr)

        # 律动贝斯（00:08 ~ 00:46）
        if 7.5 <= t_bar < 46.0:
            bass_hz = midi_to_hz(bass_midi)
            for s in range(16):
                ts = t_bar + s * step16
                if ts >= 46.0:
                    break
                if s % 2 == 0 or (t_bar >= 34.0 and s in (3, 7, 11, 15)):
                    oct_mult = 2.0 if s in (6, 14) else 1.0
                    bl, br = synth_pluck(sr, bass_hz * oct_mult, dur=0.14, amp=0.22 if t_bar >= 34.0 else 0.16)
                    add_stereo(left, right, ts, bl, br, sr)

        # 赛博晶澈琶音（全程 00:00 ~ 00:46）
        if t_bar < 46.0:
            arp_seq = [notes[0] + 12, notes[1] + 12, notes[2] + 12, notes[3] + 12, notes[4] + 12, notes[3] + 12, notes[2] + 12, notes[1] + 12]
            for s in range(16):
                ts = t_bar + s * step16
                if ts >= 46.0:
                    break
                if t_bar < 8.0 and s % 2 == 1:
                    continue
                f = midi_to_hz(arp_seq[s % len(arp_seq)])
                amp = 0.10 if t_bar < 8.0 else (0.14 if t_bar < 34.0 else 0.18)
                al, ar = synth_pluck(sr, f, dur=0.18, amp=amp)
                pan = 0.35 + 0.30 * math.sin(s * 0.9)
                add_stereo(left, right, ts, al * (1.0 - pan * 0.4), ar * (0.6 + pan * 0.4), sr)

        bar_idx += 1
        t_bar += bar_dur

    # 2. 鼓组（00:08 ~ 00:46）
    t_beat = 7.5
    b_idx = 0
    while t_beat < 46.0:
        is_climax = t_beat >= 33.75
        kick = synth_kick(sr, punch=1.18 if is_climax else 0.92)
        add_stereo(left, right, t_beat, kick, kick, sr)
        if b_idx % 2 == 1 and t_beat >= 15.0:
            sn = synth_snare(sr, rng)
            add_stereo(left, right, t_beat, sn, sn, sr)
        for sub in range(4):
            th = t_beat + sub * step16
            if th < 46.0 and (sub % 2 == 1 or is_climax):
                ht = synth_hat(sr, rng, open_hat=(sub == 2 and is_climax))
                add_stereo(left, right, th, ht * 0.9, ht * 1.1, sr)
        b_idx += 1
        t_beat += beat

    # 3. 关键节点专属音效设计：
    # (A) 00:31.0 极轻微 0.16s 异常紫红伏笔杂讯
    n_f = int(sr * 0.16)
    tf = np.linspace(0, 0.16, n_f, endpoint=False)
    flick = (rng.normal(0, 1, n_f) * 0.14 + np.sin(2.0 * np.pi * 1320 * tf) * 0.08) * np.sin(np.pi * tf / 0.16)
    add_stereo(left, right, 31.0, flick, -flick, sr)

    # (B) 00:40.2 X 型次元空间裂隙撕裂超低频冲击 + 玻璃碎裂高频
    n_rift = int(sr * 1.6)
    tr = np.linspace(0, 1.6, n_rift, endpoint=False)
    sub_boom = np.sin(2.0 * np.pi * np.cumsum(92.0 * np.exp(-tr * 2.4) + 28.0) / sr) * np.exp(-tr * 2.2) * 0.65
    glass = (rng.normal(0, 1, n_rift) - np.convolve(rng.normal(0, 1, n_rift), np.ones(5) / 5.0, mode="same")) * np.exp(-tr * 4.5) * 0.28
    add_stereo(left, right, 40.2, sub_boom + glass, sub_boom - glass * 0.85, sr)

    # 4. 00:48.30 ~ 00:49.35 突发 404 信号劫持：先切断前段蓝调音频，注入刺耳 CRT 故障静电 + 下坠磁带急停！
    cut_i = int(48.35 * sr)
    left[cut_i:] = 0.0
    right[cut_i:] = 0.0

    n_gl = int(sr * 0.95)
    tg = np.linspace(0, 0.95, n_gl, endpoint=False)
    tape_drop = np.sin(2.0 * np.pi * np.cumsum(740.0 * np.exp(-tg * 4.8) + 45.0) / sr) * np.exp(-tg * 2.4) * 0.36
    crackle = rng.normal(0, 1, n_gl) * (0.28 * np.exp(-tg * 2.0) + 0.12 * (np.sin(tg * 95) > 0.5))
    add_stereo(left, right, 48.35, tape_drop + crackle, tape_drop - crackle * 0.9, sr)

    # 5. 00:49.40 ~ 00:59.65 压轴神秘邪恶 YouKai 暗黑原声主题（深渊 C# 低频 Drone + 心跳重锤 + 诡异三全音钟声）
    n_yk = int(sr * 10.25)
    ty = np.linspace(0, 10.25, n_yk, endpoint=False)
    env_yk = np.minimum(1.0, ty / 0.55) * np.minimum(1.0, (10.25 - ty) / 0.35)
    # C#1 (34.65 Hz) + G1 三全音不协和深渊低频
    drone_l = (
        np.sin(2.0 * np.pi * 34.65 * ty) * 0.34
        + np.sin(2.0 * np.pi * 69.30 * ty + np.sin(ty * 1.8) * 1.4) * 0.18
        + np.sin(2.0 * np.pi * 98.00 * ty) * 0.09
    ) * env_yk
    drone_r = (
        np.sin(2.0 * np.pi * 34.90 * ty + 0.4) * 0.34
        + np.sin(2.0 * np.pi * 69.55 * ty + np.cos(ty * 1.7) * 1.4) * 0.18
        + np.sin(2.0 * np.pi * 97.60 * ty) * 0.09
    ) * env_yk
    add_stereo(left, right, 49.40, drone_l, drone_r, sr)

    # 压迫感慢速心跳低鼓（每 1.15s 一记双连心跳）
    thb = 49.8
    while thb < 58.6:
        hb1 = synth_kick(sr, dur=0.28, punch=0.72)
        hb2 = synth_kick(sr, dur=0.22, punch=0.45)
        add_stereo(left, right, thb, hb1, hb1, sr)
        add_stereo(left, right, thb + 0.24, hb2, hb2, sr)
        thb += 1.15

    # 诡异高音金属三全音余韵（C#5 / G5 / D5）
    for t_ch, m_ch in [(49.7, 73), (52.0, 79), (54.4, 74), (56.8, 73)]:
        cl, cr = synth_pluck(sr, midi_to_hz(m_ch), dur=1.4, amp=0.11)
        add_stereo(left, right, t_ch, cl * 1.1, cr * 0.8, sr)

    # 00:59.60 经典老式 CRT 电视机“啪”关机脆响
    n_off = int(sr * 0.18)
    toff = np.linspace(0, 0.18, n_off, endpoint=False)
    tv_off = (np.sin(2.0 * np.pi * 3200 * np.exp(-toff * 26) * toff) * 0.35 + rng.normal(0, 1, n_off) * 0.25) * np.exp(-toff * 28)
    add_stereo(left, right, 59.60, tv_off, tv_off, sr)

    # 母带柔和限幅 + 归一化
    stereo = np.stack([left, right], axis=1)
    stereo = np.tanh(stereo * 1.05) * 0.88
    pcm = (np.clip(stereo, -1.0, 1.0) * 32767.0).astype(np.int16)

    tmp_wav = OUT_DIR / "_tmp_pv_bgm_60s.wav"
    with wave.open(str(tmp_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())

    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(tmp_wav), "-c:a", "libmp3lame", "-b:a", "192k", str(out_mp3)],
        check=True,
    )
    tmp_wav.unlink(missing_ok=True)
    print(f"[OK] Composed 60s stereo soundtrack -> {out_mp3.name} ({out_mp3.stat().st_size} bytes)", flush=True)


def main() -> int:
    for fname, text in FAIRY_PV_LINES:
        out_path = OUT_DIR / fname
        ok, audio, msg = server.synthesize_doubao_tts(text, "fairy")
        if ok and len(audio) > 200:
            out_path.write_bytes(audio)
            print(f"[OK] {fname} (fairy) -> {len(audio)} bytes ({msg})", flush=True)
        else:
            print(f"[FAIL] {fname} -> {msg}", flush=True)
            return 1

    compose_bgm_60s(OUT_DIR / "pv_bgm_60s.mp3")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
