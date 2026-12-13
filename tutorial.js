/**
 * 新手教程（docs/TUTORIAL.md 的实现）
 * - 位于「开局介绍」与正式游戏之间，可随时跳过（按钮 / Esc）
 * - 复用真实战斗系统（game.state 保持 "playing"，以 game.tutorial 标记隔离刷怪 / 波次 / AI 请求 / 结算）
 * - 纯手势与纯鼠标两套操作说明与判定；摄像头不可用时可一键切到鼠标继续当前步骤
 */
import * as THREE from "three";

export const TUTORIAL_DONE_KEY = "fairy3d_tutorial_done";

// 台词原文来自 docs/TUTORIAL.md §5（clip 为 assets/youkai/voices 下的文件名，不含扩展名）
const VOICE = {
  intro: { clip: "tutorial_fairy_00", text: "欢迎接入第零节点实战演练，让我先替你校准手部同步与结印通道。" },
  s1g: { clip: "tutorial_fairy_01a", text: "第一步：仅伸出单根食指来回划切，即可用普攻清除面前的故障蜂。" },
  s1m: { clip: "tutorial_fairy_01b", text: "第一步：不按任何鼠标键，直接快速划过目标即可发动剑光普攻。" },
  s2g: { clip: "tutorial_fairy_02a", text: "第二步：伸出食指和中指并拢成双指剑指，凌空画一个 V 字冻结目标。" },
  s2m: { clip: "tutorial_fairy_02b", text: "第二步：按住鼠标左键画出 V 字，释放寒冰穿刺来控制敌军并碎甲。" },
  s3: { clip: "tutorial_fairy_03", text: "干得好！接下来试试画出 W 释放连锁雷暴，再用 Z 召出赤金火球。" },
  s4g: { clip: "tutorial_fairy_04a", text: "高能脉冲来袭！面向镜头张开全部五指停留半秒，即可撑起六棱护盾。" },
  s4m: { clip: "tutorial_fairy_04b", text: "高能脉冲来袭！按住左键画一个圆 O 或按数字 4，立刻撑起护盾格挡。" },
  s5g: { clip: "tutorial_fairy_05a", text: "SP 已满载！把拇指和食指捏紧横向拖过屏幕，撕裂出次元空间裂隙！" },
  s5m: { clip: "tutorial_fairy_05b", text: "SP 已满载！按住右键横向拖拽或按空格键，撕裂出次元空间裂隙！" },
  s6: { clip: "tutorial_fairy_06", text: "最后一步：我已投下引力黑洞并标出金色协战线，锁定核心或沿线斩击！" },
  done: { clip: "tutorial_fairy_07", text: "全套校准完成，人类与我的同步率已达标。正式攻势，现在开始。" },
};

const GHOST = {
  V: [[0.24, 0.24], [0.5, 0.78], [0.76, 0.24]],
  Z: [[0.24, 0.26], [0.76, 0.26], [0.24, 0.76], [0.76, 0.76]],
  W: [[0.18, 0.26], [0.34, 0.76], [0.5, 0.42], [0.66, 0.76], [0.82, 0.26]],
};

export function createTutorial(ctx) {
  const {
    scene, game, CORE_POS, HAND_STATE, spawnEnemy, enemiesGroup, executeAgentTool, damageEnemy,
    resetGame, showBanner, setControlMode, playScriptVoice, stopAllDialogueAudio, stopBattleVoice,
    audio, fx, worldToScreen,
  } = ctx;

  const dom = {
    hud: document.getElementById("tut-hud"),
    pill: document.getElementById("tut-step-pill"),
    title: document.getElementById("tut-title"),
    desc: document.getElementById("tut-desc"),
    hint: document.getElementById("tut-hint"),
    diagram: document.getElementById("tut-gesture-diagram"),
    toast: document.getElementById("tut-step-toast"),
    progress: document.getElementById("tut-progress-bar"),
    skip: document.getElementById("btn-tut-skip"),
    next: document.getElementById("btn-tut-next"),
    toMouse: document.getElementById("btn-tut-to-mouse"),
  };

  // 演示用高能脉冲弹（预创建，按需显隐）
  const pulse = new THREE.Group();
  const pulseCore = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 14), new THREE.MeshBasicMaterial({ color: 0xff2a6d }));
  const pulseHalo = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 0.95, 32),
    new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  pulse.add(pulseCore, pulseHalo);
  pulse.visible = false;
  scene.add(pulse);

  const T = {
    active: false,
    replay: false,
    phase: "idle", // intro | step | stepDone | complete
    step: 0,
    stepT: 0,
    phaseT: 0,
    allowQte: false,
    hoverPx: 38,
    casts: { V: 0, Z: 0, W: 0, O: 0 },
    glyphFails: 0,
    riftDone: false,
    qteDone: false,
    blocked: false,
    fired: {},
    voice: null,
    lastMode: null,
    noneFor: 0,
    camWaitT: 0,
    guide: null, // null | "V" | "WZ" | "rift" | "qte"
    pulseState: "off",
    wellRedeployAt: 0,
    highlights: new Set(),
    tutEnemies: [],
    onComplete: null,
    onSkip: null,
  };

  // ---------- 工具 ----------
  const mode = () => (game.controlMode === "mouse" ? "mouse" : "gesture");
  function say(v) {
    if (!v) return;
    T.voice = playScriptVoice("fairy", v.text, v.clip);
  }
  function setHint(text) {
    if (!dom.hint) return;
    if (text) {
      dom.hint.textContent = text;
      dom.hint.classList.remove("hidden");
    } else {
      dom.hint.classList.add("hidden");
    }
  }
  function toast(text) {
    if (!dom.toast) return;
    dom.toast.textContent = text || "";
    dom.toast.classList.toggle("ok", Boolean(text));
  }
  function highlight(id, on = true) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("tut-highlight", on);
    if (on) T.highlights.add(id);
    else T.highlights.delete(id);
  }
  function clearHighlights() {
    for (const id of T.highlights) {
      const el = document.getElementById(id);
      if (el) el.classList.remove("tut-highlight");
    }
    T.highlights.clear();
  }
  function clearEnemies() {
    for (const e of game.enemies) enemiesGroup.remove(e.mesh);
    game.enemies = [];
    T.tutEnemies = [];
  }
  function spawnTut(kind, x, z, hp) {
    spawnEnemy(kind, new THREE.Vector3(x, 1.5, z));
    const e = game.enemies[game.enemies.length - 1];
    if (!e) return null;
    e.hp = hp;
    e.maxHp = hp;
    e.speed = 0;
    e.dmg = 0;
    e.nextBlinkAt = Number.POSITIVE_INFINITY;
    e.tut = true;
    T.tutEnemies.push(e);
    return e;
  }
  const aliveTut = () => game.enemies.filter((e) => e.tut && e.hp > 0);

  // ---------- 步骤定义 ----------
  const STEPS = [
    {
      title: "基础斩击 · 普攻",
      icon: { gesture: "☝", mouse: "🖱" },
      desc: {
        gesture: "只伸出 ☝ 食指，划过面前的 2 只故障蜂（✌ 双指不会触发普攻）",
        mouse: "不按任何键，快速移动鼠标划过面前的 2 只故障蜂",
      },
      voice: { gesture: VOICE.s1g, mouse: VOICE.s1m },
      setup() {
        clearEnemies();
        spawnTut("glitch", -2.6, -8.5, 24);
        spawnTut("glitch", 2.6, -8.5, 24);
        if (mode() === "gesture") highlight("air-canvas-deck");
      },
      timed: [
        { at: 8, fn: () => setHint("手势只需伸出 1 根食指划动；鼠标不要按住左键，直接快速滑过怪物") },
        {
          at: 16,
          fn: () => {
            const alive = aliveTut();
            if (alive.length >= 2) {
              const e = alive[0];
              fx.spawnLightning3D(new THREE.Vector3(CORE_POS.x, CORE_POS.y + 0.5, CORE_POS.z - 0.3), e.mesh.position.clone(), 0x38bdf8, 0.42);
              if (damageEnemy(e, 999, "spell")) game.enemies = game.enemies.filter((x) => x !== e);
              setHint("Fairy 已用浮游炮帮你清掉 1 只，补掉剩下那只！");
            }
          },
        },
      ],
      check: () => aliveTut().length === 0,
    },
    {
      title: "寒冰符文 · V",
      icon: { gesture: "✌", mouse: "V" },
      desc: {
        gesture: "伸出 ✌ 食指+中指，凌空画一个 V，收回手指即释放：冻结并击碎绝缘甲虫的护甲",
        mouse: "按住左键画出 V 后松开（也可按数字键 1）：冻结并击碎绝缘甲虫的护甲",
      },
      voice: { gesture: VOICE.s2g, mouse: VOICE.s2m },
      setup() {
        clearEnemies();
        T.ins = spawnTut("insulator", 0, -9.0, 45);
        if (mode() === "gesture") highlight("air-canvas-deck");
      },
      timed: [
        {
          at: 18,
          fn: () => {
            highlight("card-V");
            setHint("直接点击左下角高亮的 V 卡片，或按数字键 1，也算通过");
          },
        },
      ],
      onFail() {
        if (T.glyphFails >= 2 && !T.fired.vFail) {
          T.fired.vFail = true;
          T.guide = "V";
          setHint("画 V 时拐点要尖、两边拉高（已显示描红虚线）；也可以先点左下角 V 卡片体验效果");
        }
      },
      check: (now) => {
        const e = T.ins;
        return T.casts.V >= 1 && (!e || e.hp <= 0 || e.armorBroken || now < (e.frozenUntil || 0));
      },
    },
    {
      title: "群攻 W + 爆破 Z",
      icon: { gesture: "✌", mouse: "W Z" },
      desc: {
        gesture: "✌ 双指先画 W 释放连锁雷暴清掉小怪，再画 Z 召出赤金火球轰重甲（顺序不限）",
        mouse: "左键依次画出 W 与 Z（或按数字键 3 和 2），清掉小怪并轰击重甲",
      },
      voice: { gesture: VOICE.s3, mouse: VOICE.s3 },
      setup() {
        clearEnemies();
        spawnTut("glitch", -2.8, -9.6, 20);
        spawnTut("glitch", 2.8, -9.6, 20);
        spawnTut("glitch", 0, -11.2, 20);
        spawnTut("tank", 0, -12.8, 110);
      },
      timed: [
        { at: 10, fn: () => { T.guide = "WZ"; setHint("画面中央已显示 W / Z 的描红虚线，照着画即可"); } },
      ],
      onFail() {
        if (T.glyphFails >= 3 && !T.fired.wzFail) {
          T.fired.wzFail = true;
          highlight("card-W");
          highlight("card-Z");
          setHint("可以点击高亮的 W、Z 卡片直接施法达标");
        }
      },
      check: () => T.casts.W >= 1 && T.casts.Z >= 1,
    },
    {
      title: "六棱护盾 · 🖐",
      icon: { gesture: "🖐", mouse: "O" },
      desc: {
        gesture: "高能脉冲来袭！面向镜头张开 🖐 五指保持约半秒，蓄力满圈即出盾挡下它",
        mouse: "高能脉冲来袭！按住左键画一个圆 O 并松开，或按数字键 4，撑起护盾挡下它",
      },
      voice: { gesture: VOICE.s4g, mouse: VOICE.s4m },
      setup() {
        clearEnemies();
        game.shield = 0;
        T.blocked = false;
        pulse.position.set(0, 3.2, -18.0);
        pulse.visible = true;
        T.pulseState = "approach";
      },
      timed: [
        { at: 8, fn: () => setHint("脉冲会停在核心前等你：张开五指保持不动，AIR CANVAS 里的蓄力环满圈即出盾") },
        { at: 16, fn: () => { highlight("card-O"); setHint("点击左下角高亮的护盾卡片，也能立刻开盾"); } },
      ],
      tick(now, dt) {
        if (!pulse.visible) return;
        pulseHalo.lookAt(ctx.camera.position);
        pulseHalo.rotation.z += dt * 4;
        const s = 1 + Math.sin(now * 12) * 0.12;
        pulse.scale.setScalar(s);
        const hold = new THREE.Vector3(CORE_POS.x, 1.7, CORE_POS.z - 3.0);
        const hitP = new THREE.Vector3(CORE_POS.x, CORE_POS.y + 0.4, CORE_POS.z - 1.2);
        if (T.pulseState === "approach") {
          const target = game.shield > 0 ? hitP : hold;
          const d = pulse.position.distanceTo(target);
          const step = 7.0 * dt;
          if (d <= step) {
            pulse.position.copy(target);
            T.pulseState = game.shield > 0 ? "impact" : "wait";
          } else {
            pulse.position.addScaledVector(target.clone().sub(pulse.position).normalize(), step);
          }
          if (Math.random() < 0.5) fx.spawnParticles3D(pulse.position, 0xff2a6d, 1, 2.4, 0.6);
        } else if (T.pulseState === "wait") {
          pulse.position.y = 1.7 + Math.sin(now * 5) * 0.12;
          if (game.shield > 0) T.pulseState = "strike";
        } else if (T.pulseState === "strike") {
          const d = pulse.position.distanceTo(hitP);
          const step = 14.0 * dt;
          if (d <= step) T.pulseState = "impact";
          else pulse.position.addScaledVector(hitP.clone().sub(pulse.position).normalize(), step);
        }
        if (T.pulseState === "impact") {
          pulse.visible = false;
          T.pulseState = "off";
          game.shield = Math.max(0, game.shield - 8);
          fx.spawnShockRing3D(CORE_POS, 0x34d399, 7.0, 0.5);
          fx.spawnParticles3D(hitP, 0x6ee7b7, 26, 9.0, 1.0);
          game.shake = Math.max(game.shake, 0.45);
          const scr = worldToScreen(hitP);
          ctx.addFloatText(scr.x, scr.y - 40, "护盾完美格挡!", "#6ee7b7", 20);
          T.blocked = true;
        }
      },
      check: () => T.blocked,
    },
    {
      title: "空间裂隙 · 大招",
      icon: { gesture: "🤏", mouse: "右键" },
      desc: {
        gesture: "SP 已满载：🤏 拇指与食指捏紧，直接横向拖过约 1/5 屏幕宽度，撕开空间裂隙",
        mouse: "SP 已满载：按住右键横向拖拽超过 1/6 屏幕宽度，或直接按空格键",
      },
      voice: { gesture: VOICE.s5g, mouse: VOICE.s5m },
      setup() {
        clearEnemies();
        for (const x of [-6, -2, 2, 6]) spawnTut("glitch", x, -10.5, 40);
        game.sp = game.maxSp;
        T.riftDone = false;
      },
      timed: [
        { at: 9, fn: () => { T.guide = "rift"; setHint(mode() === "gesture" ? "捏紧拇指和食指（AIR CANVAS 显示「裂隙已锁定」），照着中央虚线箭头横向拖开" : "按住右键，照着中央虚线箭头横向拖开"); } },
        { at: 18, fn: () => { highlight("card-ULT"); setHint("按空格键，或点击高亮的「裂隙」卡片，也能立刻释放"); } },
      ],
      tick() {
        if (!T.riftDone) game.sp = game.maxSp;
      },
      check: () => T.riftDone,
    },
    {
      title: "协同 QTE · Boss 战专用",
      icon: { gesture: "☝", mouse: "🖱" },
      desc: {
        gesture: "Fairy 投下了引力黑洞：用 ☝/✌ 指向金色核心环停住约半秒，或用 ✌/🤏 沿金色虚线划过（正式战斗中仅 YouKai 决战出现）",
        mouse: "把鼠标悬停在金色核心环上约半秒，或按住左键沿金色虚线拖过（正式战斗中仅 YouKai 决战出现）",
      },
      voice: { gesture: VOICE.s6, mouse: VOICE.s6 },
      setup(now) {
        clearEnemies();
        spawnTut("glitch", 0, -12.0, 200);
        T.allowQte = true;
        T.hoverPx = 38;
        T.qteDone = false;
        deployWell(now);
      },
      timed: [
        { at: 10, fn: () => { T.hoverPx = 64; T.guide = "qte"; setHint("核心判定范围已放宽：指向金色圆环停住即可"); } },
      ],
      tick(now) {
        game.sp = Math.min(game.sp, 60);
        if (!T.qteDone && !game.gravityWell.active) {
          if (!T.wellRedeployAt) T.wellRedeployAt = now + 1.2;
          else if (now >= T.wellRedeployAt) deployWell(now);
        }
      },
      check: () => T.qteDone,
    },
  ];

  function deployWell(now) {
    T.wellRedeployAt = 0;
    executeAgentTool({ name: "deploy_gravity_well", args: { duration: 6.5 } });
    game.gravityWell.until = now + 600; // 教程内不限时，直到完成 QTE
    stopBattleVoice(); // 避免 fairy_qte_ready 与教程语音叠播
  }

  // ---------- 界面 ----------
  function renderStep() {
    const st = STEPS[T.step - 1];
    const m = mode();
    T.lastMode = m;
    if (dom.pill) dom.pill.textContent = T.step > 0 ? `TUTORIAL ${T.step}/6` : "TUTORIAL";
    if (!st) return;
    if (dom.title) dom.title.textContent = st.title;
    if (dom.desc) dom.desc.textContent = st.desc[m];
    if (dom.diagram) dom.diagram.textContent = st.icon[m];
    if (dom.progress) dom.progress.style.width = `${((T.step - 1) / 6) * 100}%`;
  }

  function enterStep(idx, now) {
    T.step = idx;
    T.phase = "step";
    T.stepT = 0;
    T.fired = {};
    T.glyphFails = 0;
    T.guide = null;
    T.casts = { V: 0, Z: 0, W: 0, O: 0 };
    T.allowQte = false;
    T.hoverPx = 38;
    clearHighlights();
    setHint(null);
    toast("");
    const st = STEPS[idx - 1];
    st.setup(now);
    renderStep();
    say(st.voice[mode()]);
    if (dom.hud) {
      dom.hud.classList.remove("flash");
      void dom.hud.offsetWidth;
      dom.hud.classList.add("flash");
    }
  }

  function completeStep() {
    T.phase = "stepDone";
    T.phaseT = 0;
    T.guide = null;
    T.allowQte = false;
    clearHighlights();
    setHint(null);
    toast("✔ 本步完成");
    if (dom.progress) dom.progress.style.width = `${(T.step / 6) * 100}%`;
    audio.playKill();
    fx.spawnShockRing3D(CORE_POS, 0x34d399, 8.0, 0.5);
    pulse.visible = false;
  }

  // ---------- 生命周期 ----------
  function start({ replay = false, onComplete = null, onSkip = null } = {}) {
    cleanup();
    resetGame(true, { skipStartVoice: true, quiet: true, stage: 1 });
    T.active = true;
    T.replay = replay;
    T.onComplete = typeof onComplete === "function" ? onComplete : null;
    T.onSkip = typeof onSkip === "function" ? onSkip : null;
    T.phase = "intro";
    T.phaseT = 0;
    T.step = 0;
    T.noneFor = 0;
    T.camWaitT = 0;
    game.tutorial = T;
    game.sp = 0;
    if (dom.hud) dom.hud.classList.remove("hidden");
    if (dom.next) dom.next.classList.remove("hidden");
    if (dom.toMouse) dom.toMouse.classList.add("hidden");
    if (dom.pill) dom.pill.textContent = "STAGE 01 · TUTORIAL";
    if (dom.title) dom.title.textContent = "第一关 · 新手校准";
    if (dom.desc) dom.desc.textContent = "第 1 关（1 波教学 · 6 步校准）。随时可按 Esc 或点右上角「跳过教程」直接进入第 2 关。";
    if (dom.diagram) dom.diagram.textContent = "✦";
    if (dom.progress) dom.progress.style.width = "0%";
    setHint(null);
    toast("");
    showBanner("第 1 关 · 新手校准（1/1 波）", "本关不计分、不会失败 · 可随时跳过进入第 2 关", 2.4);
    say(VOICE.intro);
  }

  function cleanup() {
    const wasActive = T.active;
    T.active = false;
    T.phase = "idle";
    T.allowQte = false;
    T.hoverPx = 38;
    T.guide = null;
    T.tutEnemies = [];
    T.onComplete = null;
    T.onSkip = null;
    pulse.visible = false;
    T.pulseState = "off";
    clearHighlights();
    if (game.tutorial === T) game.tutorial = null;
    if (dom.hud) dom.hud.classList.add("hidden");
    if (dom.toMouse) dom.toMouse.classList.add("hidden");
    if (wasActive) stopAllDialogueAudio();
  }

  function markDone() {
    try { localStorage.setItem(TUTORIAL_DONE_KEY, "1"); } catch (_) {}
  }

  function skip() {
    if (!T.active) return;
    const cb = T.onSkip;
    markDone();
    cleanup();
    if (cb) cb();
    else resetGame(true, { stage: 2 });
  }

  function finish() {
    const cb = T.onComplete;
    markDone();
    cleanup();
    if (cb) cb();
    else resetGame(true, { skipStartVoice: true, stage: 2 });
  }

  function update(now, dt) {
    if (!T.active || game.state !== "playing") return;
    // 教程保护：蓝条常满、核心血量下限 25
    game.mp = game.maxMp;
    game.hp = Math.max(game.hp, 25);
    if (T.step < 5 || T.phase === "intro") game.sp = Math.min(game.sp, 60);

    // 操作模式变化时刷新说明（例如摄像头授权失败自动切到鼠标）
    if (T.lastMode && T.lastMode !== mode()) renderStep();

    // 摄像头兜底：手势模式下 5s 识别不到手，或摄像头未就绪 3s
    if (mode() === "gesture") {
      if (!game.camActive) T.camWaitT += dt;
      else T.camWaitT = 0;
      if (game.handState === HAND_STATE.NONE) T.noneFor += dt;
      else T.noneFor = 0;
      if ((T.camWaitT >= 3 || T.noneFor >= 5) && dom.toMouse) dom.toMouse.classList.remove("hidden");
    } else if (dom.toMouse) {
      dom.toMouse.classList.add("hidden");
    }

    T.phaseT += dt;
    if (T.phase === "intro") {
      const voiceDone = !T.voice || T.voice.done;
      if ((T.phaseT >= 2.6 && voiceDone) || T.phaseT >= 7.5) {
        if (dom.next) dom.next.classList.add("hidden");
        enterStep(1, now);
      }
      return;
    }
    if (T.phase === "step") {
      const st = STEPS[T.step - 1];
      T.stepT += dt;
      for (let i = 0; i < (st.timed || []).length; i++) {
        const tm = st.timed[i];
        if (!T.fired[`t${i}`] && T.stepT >= tm.at) {
          T.fired[`t${i}`] = true;
          tm.fn(now);
        }
      }
      if (st.tick) st.tick(now, dt);
      if (st.check(now)) completeStep();
      return;
    }
    if (T.phase === "stepDone") {
      if (T.phaseT >= 1.1) {
        if (T.step >= STEPS.length) {
          T.phase = "complete";
          T.phaseT = 0;
          clearEnemies();
          toast("✔ 第一关校准完成！");
          if (dom.title) dom.title.textContent = "第一关校准完成";
          if (dom.desc) dom.desc.textContent = "同步率达标，即将弹出关卡结算并解锁下一关入口。";
          if (dom.diagram) dom.diagram.textContent = "✦";
          say(VOICE.done);
        } else {
          enterStep(T.step + 1, now);
        }
      }
      return;
    }
    if (T.phase === "complete") {
      const voiceDone = !T.voice || T.voice.done;
      if ((T.phaseT >= 1.6 && voiceDone) || T.phaseT >= 7.0) finish();
    }
  }

  // 战斗系统回调
  function onEvent(type, data) {
    if (!T.active || T.phase !== "step") return;
    if (type === "cast" && data && T.casts[data] !== undefined) T.casts[data] += 1;
    else if (type === "glyph_fail") {
      T.glyphFails += 1;
      const st = STEPS[T.step - 1];
      if (st && st.onFail) st.onFail();
    } else if (type === "rift") T.riftDone = true;
    else if (type === "qte") T.qteDone = true;
  }

  // 描红 / 拖拽导轨（叠加在 overlay-canvas 上）
  function drawOverlay(c2d, w, h, now) {
    if (!T.active || !T.guide) return;
    c2d.save();
    c2d.globalAlpha = 0.35 + Math.sin(now * 4) * 0.08;
    c2d.setLineDash([14, 10]);
    c2d.lineWidth = 5;
    c2d.lineCap = "round";
    c2d.lineJoin = "round";
    c2d.shadowBlur = 14;
    const box = Math.min(w, h) * 0.3;
    const drawGhost = (g, cx, cy, color) => {
      const pts = GHOST[g];
      c2d.strokeStyle = color;
      c2d.shadowColor = color;
      c2d.beginPath();
      pts.forEach(([x, y], i) => {
        const px = cx - box / 2 + x * box;
        const py = cy - box / 2 + y * box;
        if (i === 0) c2d.moveTo(px, py);
        else c2d.lineTo(px, py);
      });
      c2d.stroke();
    };
    if (T.guide === "V") drawGhost("V", w * 0.5, h * 0.46, "#38bdf8");
    if (T.guide === "WZ") {
      drawGhost("W", w * 0.36, h * 0.46, "#facc15");
      drawGhost("Z", w * 0.64, h * 0.46, "#fb923c");
    }
    if (T.guide === "rift") {
      const ax = w * 0.3, ay = h * 0.62, bx = w * 0.7, by = h * 0.4;
      c2d.strokeStyle = "#e879f9";
      c2d.shadowColor = "#e879f9";
      c2d.beginPath();
      c2d.moveTo(ax, ay);
      c2d.lineTo(bx, by);
      c2d.stroke();
      c2d.setLineDash([]);
      const ang = Math.atan2(by - ay, bx - ax);
      c2d.beginPath();
      c2d.moveTo(bx, by);
      c2d.lineTo(bx - Math.cos(ang - 0.45) * 26, by - Math.sin(ang - 0.45) * 26);
      c2d.moveTo(bx, by);
      c2d.lineTo(bx - Math.cos(ang + 0.45) * 26, by - Math.sin(ang + 0.45) * 26);
      c2d.stroke();
    }
    if (T.guide === "qte" && game.gravityWell.active) {
      const scr = worldToScreen(game.gravityWell.pos3D);
      c2d.setLineDash([6, 6]);
      c2d.strokeStyle = "#67e8f9";
      c2d.shadowColor = "#67e8f9";
      c2d.lineWidth = 3;
      c2d.beginPath();
      c2d.arc(scr.x, scr.y, T.hoverPx + Math.sin(now * 6) * 4, 0, Math.PI * 2);
      c2d.stroke();
    }
    c2d.restore();
  }

  // ---------- DOM 事件 ----------
  if (dom.skip) dom.skip.addEventListener("click", (e) => { e.stopPropagation(); skip(); });
  if (dom.next) {
    dom.next.addEventListener("click", (e) => {
      e.stopPropagation();
      if (T.active && T.phase === "intro") {
        dom.next.classList.add("hidden");
        enterStep(1, performance.now() * 0.001);
      }
    });
  }
  if (dom.toMouse) {
    dom.toMouse.addEventListener("click", (e) => {
      e.stopPropagation();
      setControlMode("mouse", false);
      dom.toMouse.classList.add("hidden");
      T.noneFor = 0;
      T.camWaitT = 0;
      renderStep();
    });
  }

  return {
    start,
    skip,
    cleanup,
    update,
    onEvent,
    drawOverlay,
    isActive: () => T.active,
    debugStep: () => (T.active ? T.step : null),
    isDone: () => {
      try { return localStorage.getItem(TUTORIAL_DONE_KEY) === "1"; } catch (_) { return false; }
    },
    allowsQte: () => T.active && T.allowQte,
    qteHoverPx: () => (T.active ? T.hoverPx : 38),
  };
}
