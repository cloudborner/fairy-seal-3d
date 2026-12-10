#!/usr/bin/env python3
"""FAIRY 结印防线 3D · 后台性能监测（Windows，零第三方依赖）

自动启动：用 启动_3D结印防线.bat 或 `python server.py 8765 --open` 开游戏时，服务器会在一个最小化窗口里
          自动启动本程序（--auto --watch-port 8765），关掉游戏服务器后本程序自动写汇总并退出。
          不想要时：server.py 加 --no-perf，或设置环境变量 FAIRY_PERF=0。

手动用法（在 fairy_seal_3d 目录下）：
    python tools/perf_monitor.py              # 开始监测，Ctrl+C 或关闭窗口结束并生成汇总
    python tools/perf_monitor.py --interval 0.5
    python tools/perf_monitor.py --selftest   # 只采样 3 次打印出来，检查本机计数器是否可用

记录内容（每个采样周期一行，写入 perf_logs/<时间>/samples.csv）：
    - CPU：整机利用率（与任务管理器一致的 Processor Utility）、游戏相关进程合计
    - 内存：整机已用 / 占比 / 提交占比，游戏相关进程私有工作集
    - GPU：3D / Copy / Video Decode / Video Encode / Video Processing / Compute 引擎利用率，
           游戏相关进程 3D 占用，专用显存 / 共享显存（整机与游戏进程）
    - 磁盘：活动时间 %、读 / 写 MB/s，游戏相关进程 IO
    - 游戏侧（需游戏页面连上本程序）：当前在做什么（label）、帧率、帧耗时、draw call、三角面、JS 堆、
      期间发生的事件（状态切换、二阶段过场每个镜头、QTE、大招、施法……）
结束时生成 summary.md：按「游戏在做什么」分段统计各项平均 / 峰值，并列出最吃性能的时刻。
"""

from __future__ import annotations

import argparse
import csv
import ctypes
import json
import os
import pathlib
import signal
import socket
import sys
import threading
import time
from collections import defaultdict
from ctypes import wintypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parent.parent

# ==================== PDH（Windows 性能计数器）封装 ====================
PDH_FMT_DOUBLE = 0x00000200
PDH_FMT_NOCAP100 = 0x00008000
PDH_MORE_DATA = 0x800007D2
PDH_CSTATUS_VALID = (0, 1)


class _FmtValue(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [("longValue", ctypes.c_long), ("doubleValue", ctypes.c_double),
                    ("largeValue", ctypes.c_longlong), ("strValue", ctypes.c_void_p)]
    _fields_ = [("CStatus", wintypes.DWORD), ("u", _U)]


class _FmtItem(ctypes.Structure):
    _fields_ = [("szName", ctypes.c_wchar_p), ("FmtValue", _FmtValue)]


class _MemStatus(ctypes.Structure):
    _fields_ = [("dwLength", wintypes.DWORD), ("dwMemoryLoad", wintypes.DWORD),
                ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]


def total_phys_mb() -> float:
    ms = _MemStatus()
    ms.dwLength = ctypes.sizeof(_MemStatus)
    if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms)):
        return ms.ullTotalPhys / 1048576.0
    return 0.0


class Pdh:
    def __init__(self):
        self.dll = ctypes.WinDLL("pdh.dll")
        d = self.dll
        d.PdhOpenQueryW.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
        d.PdhOpenQueryW.restype = ctypes.c_long
        d.PdhAddEnglishCounterW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
        d.PdhAddEnglishCounterW.restype = ctypes.c_long
        d.PdhCollectQueryData.argtypes = [ctypes.c_void_p]
        d.PdhCollectQueryData.restype = ctypes.c_long
        d.PdhCloseQuery.argtypes = [ctypes.c_void_p]
        d.PdhCloseQuery.restype = ctypes.c_long
        d.PdhGetFormattedCounterValue.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(_FmtValue)]
        d.PdhGetFormattedCounterValue.restype = ctypes.c_long
        d.PdhGetFormattedCounterArrayW.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
        d.PdhGetFormattedCounterArrayW.restype = ctypes.c_long
        self.query = None
        self.counters: dict[str, ctypes.c_void_p] = {}
        self.missing: list[str] = []

    def open(self, paths: dict[str, str]):
        self.close()
        q = ctypes.c_void_p()
        st = self.dll.PdhOpenQueryW(None, None, ctypes.byref(q))
        if st != 0:
            raise OSError(f"PdhOpenQuery 失败: 0x{st & 0xffffffff:08X}")
        self.query = q
        self.counters = {}
        self.missing = []
        for key, path in paths.items():
            h = ctypes.c_void_p()
            st = self.dll.PdhAddEnglishCounterW(q, path, None, ctypes.byref(h))
            if st == 0:
                self.counters[key] = h
            else:
                self.missing.append(f"{key} ({path}) 0x{st & 0xffffffff:08X}")

    def collect(self):
        if self.query:
            self.dll.PdhCollectQueryData(self.query)

    def close(self):
        if self.query:
            try:
                self.dll.PdhCloseQuery(self.query)
            except Exception:
                pass
        self.query = None

    def value(self, key: str, nocap=False):
        h = self.counters.get(key)
        if not h:
            return None
        v = _FmtValue()
        st = self.dll.PdhGetFormattedCounterValue(h, PDH_FMT_DOUBLE | (PDH_FMT_NOCAP100 if nocap else 0), None, ctypes.byref(v))
        if st != 0 or v.CStatus not in PDH_CSTATUS_VALID:
            return None
        return v.u.doubleValue

    def array(self, key: str, nocap=False) -> list[tuple[str, float]]:
        h = self.counters.get(key)
        if not h:
            return []
        fmt = PDH_FMT_DOUBLE | (PDH_FMT_NOCAP100 if nocap else 0)
        size = wintypes.DWORD(0)
        count = wintypes.DWORD(0)
        st = self.dll.PdhGetFormattedCounterArrayW(h, fmt, ctypes.byref(size), ctypes.byref(count), None)
        if (st & 0xffffffff) != PDH_MORE_DATA or size.value == 0:
            return []
        buf = ctypes.create_string_buffer(size.value)
        st = self.dll.PdhGetFormattedCounterArrayW(h, fmt, ctypes.byref(size), ctypes.byref(count), buf)
        if st != 0:
            return []
        items = ctypes.cast(buf, ctypes.POINTER(_FmtItem * count.value)).contents
        out = []
        for it in items:
            if it.FmtValue.CStatus in PDH_CSTATUS_VALID:
                out.append((it.szName or "", it.FmtValue.u.doubleValue))
        return out


COUNTERS = {
    "cpu_util": r"\Processor Information(_Total)\% Processor Utility",
    "cpu_time": r"\Processor(_Total)\% Processor Time",
    "mem_avail_mb": r"\Memory\Available MBytes",
    "commit_pct": r"\Memory\% Committed Bytes In Use",
    "disk_idle": r"\PhysicalDisk(_Total)\% Idle Time",
    "disk_read": r"\PhysicalDisk(_Total)\Disk Read Bytes/sec",
    "disk_write": r"\PhysicalDisk(_Total)\Disk Write Bytes/sec",
    "gpu_engine": r"\GPU Engine(*)\Utilization Percentage",
    "gpu_ad_ded": r"\GPU Adapter Memory(*)\Dedicated Usage",
    "gpu_ad_sh": r"\GPU Adapter Memory(*)\Shared Usage",
    "gpu_pr_ded": r"\GPU Process Memory(*)\Dedicated Usage",
    "gpu_pr_sh": r"\GPU Process Memory(*)\Shared Usage",
    "p_pid": r"\Process(*)\ID Process",
    "p_cpu": r"\Process(*)\% Processor Time",
    "p_ws": r"\Process(*)\Working Set - Private",
    "p_io_r": r"\Process(*)\IO Read Bytes/sec",
    "p_io_w": r"\Process(*)\IO Write Bytes/sec",
}

ENGINE_TYPES = {"3D": "gpu_3d_pct", "Copy": "gpu_copy_pct", "VideoDecode": "gpu_video_decode_pct",
                "VideoEncode": "gpu_video_encode_pct", "VideoProcessing": "gpu_video_proc_pct"}

# 进程名精确匹配（不做子串，避免 "msedge" 误中 33 个 msedgewebview2 —— 那是其他桌面应用内嵌的浏览器）
DEFAULT_PROCS = ["chrome", "msedge", "firefox", "electron", "python", "pythonw"]
# 以这些前缀开头的进程也算（打包版 exe：FAIRY_Seal_3D_Portable_x.x.x / FAIRY 结印防线 3D）
DEFAULT_PREFIXES = ["fairy"]
EXCLUDE_SUBSTR = ["webview"]


def _pid_from_gpu_instance(name: str):
    # 形如 pid_12345_luid_0x..._phys_0_eng_0_engtype_3D
    if not name.startswith("pid_"):
        return None
    try:
        return int(name.split("_")[1])
    except (IndexError, ValueError):
        return None


class Sampler:
    def __init__(self, proc_keys: list[str]):
        self.pdh = Pdh()
        self.proc_keys = [k.lower() for k in proc_keys]
        self.ncpu = os.cpu_count() or 1
        self.total_mb = total_phys_mb()
        self.self_pid = os.getpid()
        self.opened_at = 0.0
        self._open()

    def _open(self):
        self.pdh.open(COUNTERS)
        self.pdh.collect()
        time.sleep(0.25)
        self.pdh.collect()
        self.opened_at = time.time()

    def _match(self, base: str) -> bool:
        b = base.lower()
        if any(x in b for x in EXCLUDE_SUBSTR):
            return False
        if b in self.proc_keys or any(b.startswith(p) for p in DEFAULT_PREFIXES):
            return True
        return any((not k.isascii()) and k in b for k in self.proc_keys)

    def sample(self) -> dict:
        # 每 60s 重建一次查询，确保新出现的进程 / GPU 引擎实例被纳入
        if time.time() - self.opened_at > 60:
            self._open()
        else:
            self.pdh.collect()
        P = self.pdh
        row: dict = {}
        cpu = P.value("cpu_util", nocap=True)
        if cpu is None:
            cpu = P.value("cpu_time")
        row["cpu_total_pct"] = _r(min(100.0, cpu) if cpu is not None else None)
        avail = P.value("mem_avail_mb")
        if avail is not None and self.total_mb:
            used = self.total_mb - avail
            row["mem_used_mb"] = _r(used, 0)
            row["mem_used_pct"] = _r(used / self.total_mb * 100)
        row["commit_pct"] = _r(P.value("commit_pct"))
        idle = P.value("disk_idle", nocap=True)
        row["disk_active_pct"] = _r(max(0.0, min(100.0, 100.0 - idle)) if idle is not None else None)
        dr, dw = P.value("disk_read"), P.value("disk_write")
        row["disk_read_mbps"] = _r(dr / 1048576 if dr is not None else None, 2)
        row["disk_write_mbps"] = _r(dw / 1048576 if dw is not None else None, 2)

        # 进程：同一对象的多个计数器在同一次采集中实例顺序一致，按序号对齐（重名实例也能正确区分）
        pids = P.array("p_pid")
        pcpu = P.array("p_cpu", nocap=True)
        pws = P.array("p_ws")
        pior = P.array("p_io_r")
        piow = P.array("p_io_w")
        game_pids: set[int] = set()
        g_cpu = g_ws = g_io = 0.0
        names_hit: dict[str, int] = defaultdict(int)
        aligned = len(pids) == len(pcpu) == len(pws)
        for i, (name, pidv) in enumerate(pids):
            base = name.split("#")[0]
            pid = int(pidv)
            if base in ("_Total", "Idle") or pid == self.self_pid or not self._match(base):
                continue
            game_pids.add(pid)
            names_hit[base] += 1
            if aligned:
                g_cpu += pcpu[i][1]
                g_ws += pws[i][1]
                if i < len(pior) and i < len(piow):
                    g_io += pior[i][1] + piow[i][1]
        row["cpu_game_pct"] = _r(g_cpu / self.ncpu) if aligned else None
        row["mem_game_mb"] = _r(g_ws / 1048576, 0) if aligned else None
        row["game_io_mbps"] = _r(g_io / 1048576, 2) if aligned else None
        row["game_procs"] = " ".join(f"{k}x{v}" for k, v in sorted(names_hit.items()))

        # GPU 引擎：先按物理引擎（luid+phys+eng）累加各进程占用，再按引擎类型取最大值（与任务管理器口径一致）
        per_engine: dict[str, float] = defaultdict(float)
        game_3d = 0.0
        for name, v in P.array("gpu_engine", nocap=True):
            if "_engtype_" not in name:
                continue
            head, etype = name.rsplit("_engtype_", 1)
            eng_key = head.split("_luid_", 1)[-1] + "|" + etype
            per_engine[eng_key] += v
            if etype == "3D" and _pid_from_gpu_instance(name) in game_pids:
                game_3d += v
        by_type: dict[str, float] = defaultdict(float)
        for k, v in per_engine.items():
            et = k.split("|", 1)[1]
            et_norm = "Compute" if et.startswith("Compute") else et
            by_type[et_norm] = max(by_type[et_norm], min(100.0, v))
        have_gpu = "gpu_engine" in P.counters
        for et, col in ENGINE_TYPES.items():
            row[col] = _r(by_type.get(et, 0.0)) if have_gpu else None
        row["gpu_compute_pct"] = _r(by_type.get("Compute", 0.0)) if have_gpu else None
        row["gpu_game_3d_pct"] = _r(min(100.0, game_3d)) if have_gpu else None
        row["gpu_dedicated_mb"] = _r(sum(v for _, v in P.array("gpu_ad_ded")) / 1048576, 0) if "gpu_ad_ded" in P.counters else None
        row["gpu_shared_mb"] = _r(sum(v for _, v in P.array("gpu_ad_sh")) / 1048576, 0) if "gpu_ad_sh" in P.counters else None
        gd = sum(v for n, v in P.array("gpu_pr_ded") if _pid_from_gpu_instance(n) in game_pids)
        gs = sum(v for n, v in P.array("gpu_pr_sh") if _pid_from_gpu_instance(n) in game_pids)
        row["gpu_game_dedicated_mb"] = _r(gd / 1048576, 0) if "gpu_pr_ded" in P.counters else None
        row["gpu_game_shared_mb"] = _r(gs / 1048576, 0) if "gpu_pr_sh" in P.counters else None
        return row


def _r(v, nd=1):
    if v is None:
        return None
    return round(float(v), nd)


# ==================== 接收游戏事件的本机 HTTP 服务 ====================
class GameLink:
    def __init__(self, events_path: pathlib.Path):
        self.lock = threading.Lock()
        self.events_fp = open(events_path, "a", encoding="utf-8")
        self.latest_hb: dict | None = None
        self.latest_hb_at = 0.0
        self.pending_events: list[str] = []
        self.event_log: list[dict] = []
        self.connected_once = False

    def ingest(self, records):
        if isinstance(records, dict):
            records = [records]
        now = time.time()
        with self.lock:
            for r in records:
                if not isinstance(r, dict):
                    continue
                r["recv"] = round(now, 3)
                self.events_fp.write(json.dumps(r, ensure_ascii=False) + "\n")
                if r.get("k") == "hb":
                    self.latest_hb = r
                    self.latest_hb_at = now
                    self.connected_once = True
                elif r.get("k") == "ev":
                    name = str(r.get("name", ""))
                    data = r.get("data")
                    if name.startswith("change:") and isinstance(data, dict):
                        if name == "change:label":
                            self.pending_events.append(f"→{data.get('to')}")
                        elif name == "change:p2shot" and data.get("to"):
                            self.pending_events.append(f"镜头{data.get('to')}")
                        elif name == "change:locked":
                            self.pending_events.append(f"技能封锁[{data.get('to')}]" if data.get("to") else "封锁解除")
                        elif name == "change:siphon":
                            self.pending_events.append("虹吸开始" if data.get("to") else "虹吸结束")
                        elif name == "change:shield":
                            self.pending_events.append("护盾展开" if data.get("to") else "护盾破碎")
                        elif name == "change:qte":
                            self.pending_events.append("QTE出现" if data.get("to") else "QTE结束")
                    else:
                        self.pending_events.append(name)
                    self.event_log.append({"t": r.get("t", now * 1000) / 1000.0, "name": name, "data": data})
            self.events_fp.flush()

    def take_row_fields(self) -> dict:
        with self.lock:
            evs = self.pending_events
            self.pending_events = []
            hb = self.latest_hb if (time.time() - self.latest_hb_at) < 3.0 else None
        out = {"events": ";".join(evs)}
        if hb:
            st = hb.get("status") or {}
            out.update({
                "label": st.get("label"), "game_state": st.get("state"), "wave": st.get("wave"),
                "p2_shot": st.get("p2shot"), "boss_hp_pct": st.get("bossHp"), "qte_on": st.get("qte"),
                "enemies": st.get("enemies"), "fx_objects": st.get("fx"),
                "locked_skills": st.get("locked") or "", "siphon_on": st.get("siphon"),
                "fps": hb.get("fps"), "frame_avg_ms": hb.get("frameAvg"), "frame_p95_ms": hb.get("frameP95"),
                "frame_max_ms": hb.get("frameMax"), "draw_calls": hb.get("calls"), "triangles": hb.get("tris"),
                "textures": hb.get("texs"), "js_heap_mb": hb.get("heapMb"),
            })
        else:
            out["label"] = "（游戏未连接）"
        return out


def make_handler(link: GameLink):
    class H(BaseHTTPRequestHandler):
        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self):
            if self.path.startswith("/ping"):
                body = b'{"ok":true,"app":"fairy_perf_monitor"}'
                self.send_response(200)
                self._cors()
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_response(404)
                self._cors()
                self.end_headers()

        def do_POST(self):
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(min(n, 2_000_000)) if n > 0 else b""
            try:
                if link is not None:
                    link.ingest(json.loads(raw.decode("utf-8") or "[]"))
            except Exception:
                pass
            self.send_response(204)
            self._cors()
            self.end_headers()

        def log_message(self, *args):
            pass

    return H


# ==================== 汇总报告 ====================
METRICS = [
    ("cpu_total_pct", "整机CPU%"), ("cpu_game_pct", "游戏进程CPU%"), ("mem_used_pct", "整机内存%"),
    ("mem_game_mb", "游戏进程内存MB"), ("gpu_3d_pct", "GPU 3D%"), ("gpu_game_3d_pct", "游戏GPU 3D%"),
    ("gpu_copy_pct", "GPU Copy%"), ("gpu_video_decode_pct", "视频解码%"), ("gpu_dedicated_mb", "专用显存MB"),
    ("gpu_shared_mb", "共享显存MB"), ("disk_active_pct", "磁盘活动%"), ("fps", "FPS"),
    ("frame_p95_ms", "帧耗时P95ms"), ("draw_calls", "DrawCall"),
]


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def write_summary(rows: list[dict], link: GameLink, out_dir: pathlib.Path, missing: list[str]):
    lines = ["# 性能监测汇总", "", f"- 采样行数：{len(rows)}",
             f"- 起止：{rows[0]['time'] if rows else '-'} → {rows[-1]['time'] if rows else '-'}",
             f"- 游戏页面是否连上：{'是' if link.connected_once else '否（只有系统数据，没有「在做什么」与帧率）'}"]
    if missing:
        lines.append(f"- 本机不可用的计数器：{'; '.join(missing)}")
    lines += ["", "## 按游戏阶段分段（平均 / 峰值）", ""]
    groups: dict[str, list[dict]] = defaultdict(list)
    order: list[str] = []
    for r in rows:
        lab = r.get("label") or "-"
        if lab not in groups:
            order.append(lab)
        groups[lab].append(r)
    header = "| 阶段 | 秒数 | " + " | ".join(n for _, n in METRICS) + " |"
    lines += [header, "|" + "---|" * (len(METRICS) + 2)]
    for lab in order:
        rs = groups[lab]
        cells = []
        for key, name in METRICS:
            vals = [x for x in (_num(r.get(key)) for r in rs) if x is not None]
            if not vals:
                cells.append("-")
                continue
            avg = sum(vals) / len(vals)
            pk = min(vals) if key == "fps" else max(vals)
            cells.append(f"{avg:.0f} / {pk:.0f}" if abs(avg) >= 10 else f"{avg:.1f} / {pk:.1f}")
        lines.append(f"| {lab} | {len(rs)} | " + " | ".join(cells) + " |")
    lines += ["", "（FPS 一列为 平均 / 最低，其余为 平均 / 最高）", ""]

    def top(key, title, reverse=True, n=8):
        cand = [r for r in rows if _num(r.get(key)) is not None]
        cand.sort(key=lambda r: _num(r.get(key)), reverse=reverse)
        lines.extend([f"## {title}", "", "| 时间 | 值 | 当时在做 | 事件 |", "|---|---|---|---|"])
        for r in cand[:n]:
            lines.append(f"| {r['time']} | {r.get(key)} | {r.get('label') or '-'} | {r.get('events') or ''} |")
        lines.append("")

    top("gpu_3d_pct", "GPU 3D 最高的时刻")
    top("cpu_total_pct", "CPU 最高的时刻")
    top("frame_max_ms", "最大卡顿帧（单帧耗时最长）")
    top("fps", "帧率最低的时刻", reverse=False)

    # Boss 技能前后帧率：每次技能生效前 3s / 期间 3s 的平均 FPS
    skill_evs = [e for e in link.event_log if str(e["name"]).startswith("boss_skill:")]
    if skill_evs and rows:
        def fps_between(t0, t1):
            vals = [_num(r.get("fps")) for r in rows if r.get("_ts") is not None and t0 <= r["_ts"] < t1]
            vals = [v for v in vals if v is not None]
            return f"{sum(vals) / len(vals):.0f}" if vals else "-"
        lines += ["## Boss 技能前后帧率", "", "| 时间 | 技能 | 前 3s FPS | 后 3s FPS | 之后 8s FPS |", "|---|---|---|---|---|"]
        for e in skill_evs:
            t = e["t"]
            lines.append(f"| {time.strftime('%H:%M:%S', time.localtime(t))} | {e['name'].split(':', 1)[1]} | {fps_between(t - 3, t)} | {fps_between(t, t + 3)} | {fps_between(t, t + 8)} |")
        lines.append("")

    # 二阶段过场逐段耗时
    ev = link.event_log
    starts = [e for e in ev if e["name"] == "change:label" and isinstance(e["data"], dict) and str(e["data"].get("to", "")).startswith("二阶段实时过场")]
    if starts:
        lines += ["## 二阶段过场时间线", ""]
        for e in ev:
            if e["name"] in ("change:p2shot",) or (e["name"] == "change:label" and "过场" in str(e["data"])):
                lines.append(f"- {time.strftime('%H:%M:%S', time.localtime(e['t']))}.{int((e['t'] % 1) * 1000):03d}  {e['name']}  {json.dumps(e['data'], ensure_ascii=False)}")
        lines.append("")
    (out_dir / "summary.md").write_text("\n".join(lines), encoding="utf-8")


# ==================== 主程序 ====================
FIELDS = [
    "time", "elapsed_s", "label", "game_state", "wave", "p2_shot", "boss_hp_pct", "qte_on", "events",
    "fps", "frame_avg_ms", "frame_p95_ms", "frame_max_ms", "draw_calls", "triangles", "textures", "js_heap_mb",
    "enemies", "fx_objects", "locked_skills", "siphon_on",
    "cpu_total_pct", "cpu_game_pct", "mem_used_mb", "mem_used_pct", "commit_pct", "mem_game_mb",
    "gpu_3d_pct", "gpu_copy_pct", "gpu_video_decode_pct", "gpu_video_encode_pct", "gpu_video_proc_pct",
    "gpu_compute_pct", "gpu_game_3d_pct", "gpu_dedicated_mb", "gpu_shared_mb", "gpu_game_dedicated_mb",
    "gpu_game_shared_mb", "disk_active_pct", "disk_read_mbps", "disk_write_mbps", "game_io_mbps", "game_procs",
]


def main() -> int:
    ap = argparse.ArgumentParser(description="FAIRY 3D 后台性能监测")
    ap.add_argument("--interval", type=float, default=1.0, help="采样间隔秒（默认 1.0，最小 0.25）")
    ap.add_argument("--port", type=int, default=8799, help="接收游戏事件的本机端口（默认 8799，需与 perf_probe.js 一致）")
    ap.add_argument("--out", default=str(ROOT / "perf_logs"), help="日志输出目录")
    ap.add_argument("--procs", default=",".join(DEFAULT_PROCS), help="计入「游戏进程」的进程名（精确匹配，不含 .exe），逗号分隔；fairy 开头的进程自动计入")
    ap.add_argument("--selftest", action="store_true", help="采样 3 次并打印，检查计数器是否可用")
    ap.add_argument("--watch-port", type=int, default=0, help="监视游戏服务器端口：服务器关闭约 6s 后自动结束（由 server.py 自动启动时传入）")
    ap.add_argument("--auto", action="store_true", help="由游戏自动启动（结束时不停留）")
    args = ap.parse_args()
    if os.name != "nt":
        print("本程序只支持 Windows。")
        return 2
    interval = max(0.25, args.interval)
    procs = [p.strip() for p in args.procs.split(",") if p.strip()]
    if args.selftest:
        sampler = Sampler(procs)
        if sampler.pdh.missing:
            print("[提示] 以下计数器本机不可用，对应列会留空：")
            for m_ in sampler.pdh.missing:
                print("   -", m_)
        for _ in range(3):
            time.sleep(1.0)
            print(json.dumps(sampler.sample(), ensure_ascii=False))
        return 0

    # 先占住端口再初始化计数器（初始化可能要 1~2s），让刚打开的游戏页面尽快连上
    out_dir = pathlib.Path(args.out) / time.strftime("%Y%m%d_%H%M%S")
    try:
        srv_probe = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(None))
    except OSError as e:
        print(f"[提示] 端口 {args.port} 已被占用（{e}），应该已经有一个监测程序在运行，本次不再重复启动。")
        if not args.auto:
            time.sleep(3)
        return 1
    out_dir.mkdir(parents=True, exist_ok=True)
    link = GameLink(out_dir / "events.jsonl")
    srv_probe.RequestHandlerClass = make_handler(link)
    srv = srv_probe
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    if os.name == "nt":
        try:
            os.system("title FAIRY 3D 性能监测（最小化即可，关闭游戏后自动结束）")
        except Exception:
            pass
    sampler = Sampler(procs)
    if sampler.pdh.missing:
        print("[提示] 以下计数器本机不可用，对应列会留空：")
        for m_ in sampler.pdh.missing:
            print("   -", m_)

    # 关闭控制台窗口（CTRL_CLOSE_EVENT 在 Windows 上表现为 SIGBREAK）时也走正常收尾，写出汇总
    def _graceful(*_a):
        raise KeyboardInterrupt
    for sig_name in ("SIGBREAK", "SIGTERM"):
        if hasattr(signal, sig_name):
            try:
                signal.signal(getattr(signal, sig_name), _graceful)
            except (ValueError, OSError):
                pass

    watch = {"seen": False, "down_since": None, "start": time.time()}

    def server_gone() -> bool:
        if not args.watch_port:
            return False
        try:
            with socket.create_connection(("127.0.0.1", args.watch_port), timeout=0.3):
                up = True
        except OSError:
            up = False
        now_ = time.time()
        if up:
            watch["seen"] = True
            watch["down_since"] = None
            return False
        if not watch["seen"]:
            return now_ - watch["start"] > 90
        if watch["down_since"] is None:
            watch["down_since"] = now_
        return now_ - watch["down_since"] >= 6.0

    csv_fp = open(out_dir / "samples.csv", "w", encoding="utf-8-sig", newline="")
    writer = csv.DictWriter(csv_fp, fieldnames=FIELDS, extrasaction="ignore")
    writer.writeheader()
    rows: list[dict] = []
    t0 = time.time()
    print("=" * 64)
    print(f"  FAIRY 3D 性能监测已启动 · 每 {interval}s 采样一次")
    print(f"  日志目录：{out_dir}")
    print(f"  现在打开 / 刷新游戏页面即可自动连上（Ctrl+F5）。按 Ctrl+C 结束并生成汇总。")
    print("=" * 64)
    next_t = time.time()
    last_summary = time.time()
    last_watch = 0.0
    stop_reason = "手动结束"
    try:
        while True:
            if time.time() - last_watch >= 2.0:
                last_watch = time.time()
                if server_gone():
                    stop_reason = "检测到游戏服务器已关闭，自动结束"
                    break
            next_t += interval
            row = sampler.sample()
            row.update(link.take_row_fields())
            now = time.time()
            row["time"] = time.strftime("%H:%M:%S", time.localtime(now)) + f".{int((now % 1) * 1000):03d}"
            row["elapsed_s"] = round(now - t0, 2)
            row["_ts"] = now
            writer.writerow(row)
            csv_fp.flush()
            rows.append(row)
            fps = row.get("fps")
            print(f"[{row['time'][:8]}] {str(row.get('label'))[:18]:<18} CPU {row.get('cpu_total_pct')}%"
                  f" | GPU3D {row.get('gpu_3d_pct')}% | 显存 {row.get('gpu_dedicated_mb')}MB"
                  f" | 内存 {row.get('mem_used_pct')}% | 磁盘 {row.get('disk_active_pct')}%"
                  f" | FPS {fps if fps is not None else '-'}" + (f" | {row['events'][:40]}" if row.get("events") else ""))
            # 每 30s 刷新一次汇总，万一窗口被强杀也有最近的报告
            if time.time() - last_summary >= 30 and rows:
                last_summary = time.time()
                try:
                    write_summary(rows, link, out_dir, sampler.pdh.missing)
                except Exception:
                    pass
            time.sleep(max(0.0, next_t - time.time()))
    except KeyboardInterrupt:
        pass
    finally:
        srv.shutdown()
        csv_fp.close()
        link.events_fp.close()
        sampler.pdh.close()
        if rows:
            write_summary(rows, link, out_dir, sampler.pdh.missing)
        print(f"\n{stop_reason}。明细：{out_dir / 'samples.csv'}  汇总：{out_dir / 'summary.md'}")
        if args.auto:
            time.sleep(2)
    return 0


if __name__ == "__main__":
    sys.exit(main())
