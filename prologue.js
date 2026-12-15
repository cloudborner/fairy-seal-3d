/**
 * 开局前《绝区零》式漫画分镜播放器（docs/PROLOGUE_STORYBOARD.md）
 * - 仅首次开局触发，记录于 localStorage (`fairy3d_prologue_done`)
 * - 5 页 10 格（38.0s）：仅用「A 追加分格 (320ms)」与「B 整页替换 (380ms)」两种转场
 * - 左键点击先补全打字机文字，再次点击推进下一节拍；右上角跳过按钮或 Esc 立即结束
 */
export const PROLOGUE_DONE_KEY = "fairy3d_prologue_done";

const SFX_TERMINAL_BOOT = "./assets/sfx/sfx_terminal_boot.mp3";
const SFX_RADAR_PING = "./assets/sfx/sfx_radar_ping.mp3";

const BEATS = [
  {
    id: "P1",
    page: 1,
    transition: "page",
    t: 0.0,
    delayTextMs: 400,
    angle: 11,
    tone: "cyan",
    layout: "full-left",
    panelWidth: "63%",
    bg: "#000000",
    img: "./assets/prologue/p_panel_P1.png?v=20261215",
    role: "fairy",
    speaker: "Fairy · 外环第零节点",
    clip: "prologue_fairy_01",
    text: "外环第零观测节点，底层边界协议正在重构。",
    bubblePos: { left: "4%", bottom: "9%" },
    tail: "up-left",
    bgm: true,
    sfx: "sealStart",
  },
  {
    id: "P2",
    page: 1,
    transition: "A",
    t: 3.5,
    delayTextMs: 350,
    angle: 11,
    tone: "cyan",
    layout: "append-right-42",
    splitClass: "split-right-42",
    bg: "#020612",
    img: "./assets/prologue/p_panel_P2.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_02",
    text: "晚安，或者早安，民间观测员。我是受限驻留在此的管家，Fairy。",
    bubblePos: { right: "4%", bottom: "9%" },
    tail: "up-right",
  },
  {
    id: "P3",
    page: 2,
    transition: "B",
    t: 8.5,
    delayTextMs: 400,
    angle: 13,
    tone: "cyan",
    layout: "full-left",
    panelWidth: "61%",
    bg: "#000000",
    img: "./assets/prologue/p_panel_P3.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_03",
    text: "面前的发光总线是整座隔离带的咽喉，绝不能让异常体触碰核心。",
    bubblePos: { left: "4%", top: "10%" },
    tail: "down-left",
    sfxUrl: SFX_TERMINAL_BOOT,
  },
  {
    id: "P4",
    page: 2,
    transition: "A",
    t: 12.5,
    delayTextMs: 350,
    angle: 13,
    tone: "cyan",
    layout: "append-right-46",
    splitClass: "split-right-46",
    bg: "#000000",
    fitPos: "center bottom",
    img: "./assets/prologue/p_panel_P4.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_04",
    text: "这里不需要笨重的制式火控，只需要你的直觉、手势与空间向量。",
    bubblePos: { right: "4%", bottom: "9%" },
    tail: "up-right",
    sfx: "slash",
  },
  {
    id: "P5",
    page: 3,
    transition: "B",
    t: 17.0,
    delayTextMs: 400,
    angle: -12,
    tone: "crimson",
    layout: "full-left",
    panelWidth: "65%",
    bg: "#040714",
    img: "./assets/prologue/p_panel_P5.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_05",
    text: "侦测到红方导演脚本正在唤醒六种构装体，企图撕毁隔离防火墙。",
    bubblePos: { left: "4%", bottom: "9%" },
    tail: "up-left",
    sfx: "glitch",
  },
  {
    id: "P6",
    page: 3,
    transition: "A",
    t: 21.2,
    delayTextMs: 350,
    angle: -12,
    tone: "crimson",
    layout: "append-right-40",
    splitClass: "split-right-40",
    bg: "#020511",
    img: "./assets/prologue/p_panel_P6.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_06",
    text: "小心，对方会实时记录你的惯用招式并动态换兵反制。",
    bubblePos: { right: "4%", top: "10%" },
    tail: "down-right",
    sfxUrl: SFX_RADAR_PING,
  },
  {
    id: "P7",
    page: 4,
    transition: "B",
    t: 25.5,
    delayTextMs: 380,
    angle: 14,
    tone: "cyan",
    layout: "full-left",
    panelWidth: "100%",
    bg: "#000000",
    img: "./assets/prologue/p_panel_P7.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_07",
    text: "我会用引力场为你聚怪做球，你只需凌空画符或斩开防线破绽。",
    bubblePos: { left: "4%", top: "10%" },
    tail: "down-left",
    sfx: "comboSpells",
  },
  {
    id: "P8",
    page: 4,
    transition: "A-circle",
    t: 28.5,
    delayTextMs: 350,
    angle: 14,
    tone: "cyan",
    layout: "circle-br",
    bg: "#010510",
    img: "./assets/prologue/p_panel_P8.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_08",
    text: "人类与非标准终端的同步链路正在建立，准备见证空间裂隙。",
    bubblePos: { right: "32%", bottom: "14%" },
    tail: "right",
  },
  {
    id: "P9",
    page: 5,
    transition: "B",
    t: 32.5,
    delayTextMs: 380,
    angle: 15,
    tone: "cyan",
    layout: "full-left",
    panelWidth: "100%",
    bg: "#000000",
    img: "./assets/prologue/p_panel_P9.png?v=20261215",
    role: "fairy",
    speaker: "Fairy",
    clip: "prologue_fairy_09",
    text: "全频段协同接驳完成。在正式迎敌前，先完成一分钟的体感校准吧。",
    bubblePos: { left: "4%", bottom: "9%" },
    tail: "up-left",
    sfx: "rift",
  },
  {
    id: "P10",
    page: 5,
    transition: "A-sliver",
    t: 35.8,
    delayTextMs: 260,
    angle: 15,
    tone: "crimson",
    layout: "sliver-tr-18",
    bg: "#000000",
    img: "./assets/prologue/p_panel_P10.png?v=20261215",
    role: "unknown",
    speaker: "未知频段",
    clip: null,
    silent: true,
    text: "……",
    bubblePos: { right: "26%", top: "45%" },
    tail: "right",
    sfx: "glitchShort",
  },
];

const TOTAL_DUR_SEC = 38.0;

export function createPrologue(ctx) {
  const { game, bgm, audio, playScriptVoice, stopAllDialogueAudio, runBlackFadeTransition } = ctx;

  const dom = {
    overlay: document.getElementById("prologue-overlay"),
    stage: document.getElementById("prologue-stage"),
    skipBtn: document.getElementById("btn-prologue-skip"),
    progress: document.getElementById("prologue-progress-bar"),
  };

  const state = {
    active: false,
    replay: false,
    token: 0,
    idx: -1,
    onDone: null,
    beatTimers: [],
    bubbleTimer: null,
    typeTimer: null,
    activeSfx: [],
    currentPageEl: null,
    outgoingPage: null,
    retireTimer: null,
    nextPanelImage: null,
    currentBubbleEl: null,
    bubbleExitTimers: [],
    startedBgm: false,
    bubbleShown: false,
    typingDone: true,
    typingFullText: "",
    typingTextEl: null,
    closing: false,
  };

  function isDone() {
    try {
      return localStorage.getItem(PROLOGUE_DONE_KEY) === "1";
    } catch (_) {
      return false;
    }
  }

  function markDone() {
    try {
      localStorage.setItem(PROLOGUE_DONE_KEY, "1");
    } catch (_) {}
  }

  function clearBeatTimers() {
    while (state.beatTimers.length) clearTimeout(state.beatTimers.pop());
    if (state.bubbleTimer) {
      clearTimeout(state.bubbleTimer);
      state.bubbleTimer = null;
    }
    if (state.typeTimer) {
      clearInterval(state.typeTimer);
      state.typeTimer = null;
    }
  }

  function clearBubbleExitTimers() {
    while (state.bubbleExitTimers.length) clearTimeout(state.bubbleExitTimers.pop());
  }

  function dismissCurrentBubble() {
    const old = state.currentBubbleEl;
    if (!old) return;
    state.currentBubbleEl = null;
    old.classList.remove("pop");
    old.classList.add("exiting");
    const timer = setTimeout(() => {
      const i = state.bubbleExitTimers.indexOf(timer);
      if (i >= 0) state.bubbleExitTimers.splice(i, 1);
      old.remove();
    }, 180);
    state.bubbleExitTimers.push(timer);
  }

  function onNextFrame(tok, fn) {
    requestAnimationFrame(() => {
      if (!state.active || state.token !== tok) return;
      requestAnimationFrame(() => {
        if (!state.active || state.token !== tok) return;
        fn();
      });
    });
  }

  function stopPrologueBgm(fadeMs = 300) {
    if (!state.startedBgm) return;
    state.startedBgm = false;
    bgm?.setDucked?.(false, fadeMs);
    bgm?.fadeOutStop?.(fadeMs);
  }

  function stopActiveSfx() {
    while (state.activeSfx.length) {
      const a = state.activeSfx.pop();
      try {
        a.pause();
        a.currentTime = 0;
      } catch (_) {}
    }
  }

  function playSfxFile(url, volume = 0.45) {
    if (!audio?.enabled || !url) return;
    try {
      const a = new Audio(url);
      a.volume = volume;
      const drop = () => {
        const idx = state.activeSfx.indexOf(a);
        if (idx >= 0) state.activeSfx.splice(idx, 1);
      };
      a.addEventListener?.("ended", drop, { once: true });
      a.addEventListener?.("error", drop, { once: true });
      state.activeSfx.push(a);
      a.play().catch(drop);
    } catch (_) {}
  }

  function triggerBeatAudio(beat, tok) {
    if (beat.bgm && bgm) {
      state.startedBgm = true;
      bgm.play("normal", { ducked: true, fadeMs: 800 });
    }
    if (beat.sfxUrl) playSfxFile(beat.sfxUrl, 0.48);
    if (!audio?.enabled) return;
    if (beat.sfx === "sealStart") audio.playSealStart();
    else if (beat.sfx === "slash") audio.playSlash();
    else if (beat.sfx === "glitch" || beat.sfx === "glitchShort") audio.playIntrusionGlitch();
    else if (beat.sfx === "comboSpells") {
      audio.playSpell("W");
      const id = setTimeout(() => {
        if (state.active && state.token === tok && audio.enabled) audio.playSpell("Z");
      }, 280);
      state.beatTimers.push(id);
    } else if (beat.sfx === "rift") {
      const id = setTimeout(() => {
        if (state.active && state.token === tok && audio.enabled) audio.playSpatialRift();
      }, 480);
      state.beatTimers.push(id);
    }
  }

  function finishTypewriterNow() {
    if (state.typeTimer) {
      clearInterval(state.typeTimer);
      state.typeTimer = null;
    }
    if (state.typingTextEl) state.typingTextEl.textContent = state.typingFullText;
    state.typingDone = true;
  }

  function createPageEl(beat) {
    const pageEl = document.createElement("div");
    pageEl.className = "prologue-page";
    pageEl.dataset.page = String(beat.page);
    return pageEl;
  }

  // 整页退出跨越当前节拍：连点追加分格时，不应连同文字计时器一起取消回收。
  function retirePage() {
    if (state.retireTimer !== null) clearTimeout(state.retireTimer);
    state.retireTimer = null;
    state.outgoingPage?.remove();
    state.outgoingPage = null;
  }

  function createPanelImage(beat) {
    const img = document.createElement("img");
    img.src = beat.img;
    img.alt = beat.id;
    img.draggable = false;
    return img;
  }

  function appendPanel(pageEl, beat, tok) {
    const isDiagonal = beat.layout.startsWith("append-") || beat.layout === "sliver-tr-18";
    const panel = document.createElement("div");
    panel.className = `prologue-panel layout-${beat.layout} tone-${beat.tone}${isDiagonal ? " has-diagonal-cut" : ""}`;
    panel.style.setProperty("--cut-deg", `${beat.angle}deg`);
    if (beat.panelWidth) panel.style.setProperty("--left-panel-w", beat.panelWidth);

    const inner = document.createElement("div");
    inner.className = "prologue-panel-inner";
    inner.style.background = beat.bg || "#030714";

    const img = state.nextPanelImage || createPanelImage(beat);
    state.nextPanelImage = null;
    img.className = `prologue-img${beat.featherX ? " edge-feather-x" : ""}`;
    if (beat.fitPos) img.style.objectPosition = beat.fitPos;
    inner.appendChild(img);

    const vignette = document.createElement("div");
    vignette.className = "prologue-panel-vignette";
    inner.appendChild(vignette);

    panel.appendChild(inner);

    if (isDiagonal) {
      const seam = document.createElement("div");
      seam.className = `prologue-seam tone-${beat.tone}`;
      panel.appendChild(seam);
    }

    pageEl.appendChild(panel);
    onNextFrame(tok, () => {
      panel.classList.add("entered");
      if (beat.splitClass) pageEl.classList.add(beat.splitClass);
    });
    return panel;
  }

  function showBubble(pageEl, beat, tok, immediateText = false) {
    state.bubbleTimer = null;
    state.bubbleShown = true;
    dismissCurrentBubble();
    const bubble = document.createElement("div");
    bubble.className = `prologue-bubble tone-${beat.tone} tail-${beat.tail}${beat.silent ? " is-silent" : ""}`;
    if (beat.bubblePos.left) bubble.style.left = beat.bubblePos.left;
    if (beat.bubblePos.right) bubble.style.right = beat.bubblePos.right;
    if (beat.bubblePos.top) bubble.style.top = beat.bubblePos.top;
    if (beat.bubblePos.bottom) bubble.style.bottom = beat.bubblePos.bottom;

    if (!beat.silent) {
      const tag = document.createElement("div");
      tag.className = "prologue-bubble-speaker";
      tag.textContent = beat.speaker;
      bubble.appendChild(tag);
    }

    const txt = document.createElement("div");
    txt.className = "prologue-bubble-text";
    bubble.appendChild(txt);

    pageEl.appendChild(bubble);
    state.currentBubbleEl = bubble;

    onNextFrame(tok, () => bubble.classList.add("pop"));

    if (beat.clip) {
      playScriptVoice("fairy", beat.text, beat.clip);
    }

    if (beat.silent || immediateText) {
      txt.textContent = beat.text;
      state.typingFullText = beat.text;
      state.typingTextEl = txt;
      finishTypewriterNow();
      return;
    }

    if (state.typeTimer) {
      clearInterval(state.typeTimer);
      state.typeTimer = null;
    }
    state.typingDone = false;
    state.typingFullText = beat.text;
    state.typingTextEl = txt;
    let i = 0;
    state.typeTimer = setInterval(() => {
      if (!state.active || state.token !== tok) {
        clearInterval(state.typeTimer);
        state.typeTimer = null;
        return;
      }
      i += 1;
      txt.textContent = beat.text.slice(0, i);
      if (i >= beat.text.length) finishTypewriterNow();
    }, 28);
  }

  function renderBeat(idx) {
    if (!state.active || idx < 0 || idx >= BEATS.length || !dom.stage) return;
    clearBeatTimers();
    stopActiveSfx();
    stopAllDialogueAudio?.();
    const tok = state.token;
    state.idx = idx;
    state.bubbleShown = false;
    state.typingDone = false;
    const beat = BEATS[idx];

    if (beat.transition === "page" || beat.transition === "B" || !state.currentPageEl) {
      const oldPage = state.currentPageEl;
      state.currentBubbleEl = null;
      const nextPage = createPageEl(beat);
      if (beat.transition === "B" && oldPage) {
        oldPage.classList.add("dimmed-out");
        nextPage.classList.add("page-enter-b");
        nextPage.style.setProperty("--cut-deg", `${beat.angle}deg`);
      } else {
        nextPage.classList.add("page-enter-fade");
      }
      appendPanel(nextPage, beat, tok);
      dom.stage.appendChild(nextPage);
      state.currentPageEl = nextPage;
      onNextFrame(tok, () => nextPage.classList.add("page-entered"));

      if (oldPage) {
        retirePage();
        state.outgoingPage = oldPage;
        state.retireTimer = setTimeout(retirePage, 480);
      }
    } else {
      dismissCurrentBubble();
      appendPanel(state.currentPageEl, beat, tok);
    }

    triggerBeatAudio(beat, tok);

    // 仅提前解码下一格，直接复用该图片节点。失败时仍由浏览器正常加载，绝不阻塞推进。
    const next = BEATS[idx + 1];
    if (next) {
      state.nextPanelImage = createPanelImage(next);
      state.nextPanelImage.decode?.().catch(() => {});
    }

    state.bubbleTimer = setTimeout(() => {
      if (!state.active || state.token !== tok) return;
      showBubble(state.currentPageEl, beat, tok, false);
    }, beat.delayTextMs);

    if (dom.progress) {
      dom.progress.style.width = `${(((idx + 1) / BEATS.length) * 100).toFixed(1)}%`;
    }
  }

  function cleanup() {
    state.token += 1;
    state.active = false;
    state.closing = false;
    clearBeatTimers();
    clearBubbleExitTimers();
    stopActiveSfx();
    stopPrologueBgm(200);
    if (stopAllDialogueAudio) stopAllDialogueAudio();
    retirePage();
    state.currentPageEl = null;
    state.currentBubbleEl = null;
    state.nextPanelImage = null;
    state.typingTextEl = null;
    state.onDone = null;
    if (dom.stage) dom.stage.innerHTML = "";
    if (dom.progress) dom.progress.style.width = "0%";
    if (dom.overlay) dom.overlay.classList.add("hidden");
  }

  function finishPrologue(skipped) {
    if (!state.active || state.closing) return;
    state.closing = true;
    const onDone = state.onDone;
    markDone();
    clearBeatTimers();
    stopActiveSfx();
    stopPrologueBgm(skipped ? 240 : 350);
    if (stopAllDialogueAudio) stopAllDialogueAudio();

    if (skipped || !runBlackFadeTransition) {
      cleanup();
      if (typeof onDone === "function") onDone();
      return;
    }

    const tok = state.token;
    runBlackFadeTransition(350, 80, 350, () => {
      if (state.token !== tok || !state.closing) return;
      cleanup();
      if (typeof onDone === "function") onDone();
    });
  }

  function handleClickAdvance(e) {
    if (!state.active || state.closing) return;
    if (e && e.target && typeof e.target.closest === "function" && e.target.closest("#btn-prologue-skip")) return;
    if (!state.bubbleShown) {
      if (state.bubbleTimer) {
        clearTimeout(state.bubbleTimer);
        state.bubbleTimer = null;
      }
      const beat = BEATS[state.idx];
      if (beat && state.currentPageEl) showBubble(state.currentPageEl, beat, state.token, true);
      return;
    }
    if (!state.typingDone) {
      finishTypewriterNow();
      return;
    }
    if (state.idx + 1 < BEATS.length) {
      renderBeat(state.idx + 1);
    } else {
      finishPrologue(false);
    }
  }

  if (dom.skipBtn) {
    dom.skipBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      finishPrologue(true);
    });
  }
  if (dom.overlay) {
    dom.overlay.addEventListener("click", handleClickAdvance);
  }

  function start(opts = {}) {
    cleanup();
    if (!dom.overlay || !dom.stage) {
      if (typeof opts.onDone === "function") opts.onDone();
      return;
    }
    state.active = true;
    state.replay = Boolean(opts.replay);
    state.onDone = opts.onDone || null;
    game.state = "prologue";
    dom.overlay.classList.remove("hidden");
    renderBeat(0);
  }

  return {
    start,
    advance: () => handleClickAdvance(),
    skip: () => finishPrologue(true),
    cleanup,
    isActive: () => state.active,
    isDone,
  };
}
