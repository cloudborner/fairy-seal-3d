import tools from "./agent_tools.json" with { type: "json" };

export const BASE_SKILLS = {
  V: { name: "寒冰穿刺", mp: 15, color: "#38bdf8", hex: 0x38bdf8, sub: "低耗小圈控场 · 僵直 2s" },
  Z: { name: "赤金烈焰火球", mp: 50, color: "#fb923c", hex: 0xfb923c, sub: "高耗单发巨型火球" },
  W: { name: "连锁雷暴", mp: 32, color: "#facc15", hex: 0xfacc15, sub: "中耗大范围群伤" },
  O: { name: "六棱护盾", mp: 30, color: "#34d399", hex: 0x34d399, sub: "核心护盾 + 修复" },
};
const specs = new Map(tools.map(t => [t.function.name, t.function.parameters]));
export const denied = (reason, message) => ({ success: false, reason, message });
export const applied = (message, changes = {}) => ({ success: true, message, changes });

export function checkAction(call, state) {
  const spec = specs.get(call?.name);
  const args = call?.args;
  const invalid = () => denied("INVALID_CALL", "工具或参数不合法");
  if (!spec || !args || typeof args !== "object" || Array.isArray(args)) return invalid();
  if (spec.required?.some(k => !Object.hasOwn(args, k))) return invalid();
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(spec.properties, key)) return invalid();
    const p = spec.properties[key];
    if (p.enum ? !p.enum.includes(value) :
      !Number.isFinite(value) || (p.type === "integer" && !Number.isInteger(value)) ||
      value < p.minimum || value > p.maximum) return invalid();
  }
  if (args.target_kind || ["deploy_gravity_well", "tactical_freeze"].includes(call.name)) {
    if (!state.enemy_count || (args.target_kind && args.target_kind !== "nearest" &&
        !state.enemy_kinds.includes(args.target_kind))) return denied("TARGET_GONE", "目标已离场");
  }
  if (call.name === "deploy_gravity_well" && state.qte_active) return denied("QTE_ACTIVE", "保留当前协同机会");
  if (call.name === "trigger_spatial_rift" && state.sp < 100) return denied("LOW_SP", "SP 不足");
  if (call.name === "cast_spell") {
    if (state.locked?.includes(args.glyph)) return denied("LOCKED", "技能暂不可用");
    if (state.on_cooldown) return denied("COOLDOWN", "技能冷却中");
    if (state.mp < state.costs[args.glyph]) return denied("LOW_MP", "MP 不足");
  }
  return null;
}

// Only called after validation. These deltas drive both the battle HUD and the lab.
export function applySupport({name, args}, state) {
  const gains = name === "supply_mp" ? {mp: args.amount} :
    name === "overclock_sp" ? {sp: args.amount} :
    name === "deploy_aegis_shield" ? {shield: args.shield, hp: args.heal ?? 12} : null;
  if (!gains) return null;
  const caps = {mp: state.maxMp, sp: state.maxSp, hp: state.maxHp, shield: 80};
  const changes = {}, labels = {mp:"MP", sp:"SP", hp:"HP", shield:"护盾"};
  for (const [key, gain] of Object.entries(gains)) {
    const before = state[key];
    const after = Math.max(before, Math.min(caps[key], before + gain));
    if (after === before) continue;
    state[key] = after;
    changes[key] = {before, after, delta: after - before};
  }
  const parts = Object.entries(changes).map(([k,v]) => labels[k] + " +" + (+v.delta.toFixed(2)));
  return parts.length ? applied(parts.join(" · "), changes) : denied("FULL", "资源已满");
}

// Allow one bounded local correction per turn. Never auto-spend player resources again.
export function correction(reason, state) {
  if (reason === "LOW_MP") return {name:"supply_mp", args:{amount:24}};
  if (reason === "LOW_SP") return {name:"overclock_sp", args:{amount:10}};
  if (reason === "TARGET_GONE") return null;
  if (reason !== "INVALID_CALL" && reason !== "UNAVAILABLE") return null;
  if (state.hp < 56 && state.shield < 18) return {name:"deploy_aegis_shield", args:{shield:34, heal:12}};
  if (state.mp < 40) return {name:"supply_mp", args:{amount:24}};
  if (state.sp < 100) return {name:"overclock_sp", args:{amount:10}};
  return null;
}

export function resolveActions(calls, snapshot, execute, current, unavailable = false) {
  const results = [];
  let retry = unavailable ? "UNAVAILABLE" : null;
  function run(call, recovery) {
    const blocked = checkAction(call, snapshot());
    const result = blocked || execute(call);
    results.push({name: blocked?.reason === "INVALID_CALL" ? "invalid" : call.name, recovery, ...result});
    if (!result.success && !retry) retry = result.reason;
  }
  for (const call of calls.slice(0,2)) {
    if (!current()) break;
    run(call, false);
  }
  if (retry && results.length < 2 && current()) {
    const replacement = correction(retry, snapshot());
    if (replacement) run(replacement, true);
  }
  return results;
}

// One live request. Higher priorities preempt, equal priorities retain FIFO order.
export function createOrderQueue(start, notify, clock = () => performance.now()) {
  let active;
  const waiting = [];
  function cancel() {
    waiting.length = 0;
    active?.controller.abort();
    active = null;
  }
  async function launch(order) {
    const controller = new AbortController();
    const task = active = { controller, order };
    try {
      await start(order, controller.signal);
    } finally {
      if (active === task) {
        active = null;
        while (waiting.length) {
          const next = waiting.shift();
          if (clock() - next.at > 6500) { notify("排队指令已过期，请重新下达"); continue; }
          void launch(next);
          break;
        }
      }
    }
  }
  function submit(order) {
    const priority = order.trigger === "auto" ? 0 : /救|紧急|快.*盾|保护|护盾|回血/.test(order.text) ? 2 : 1;
    const item = {...order, priority, at:clock()};
    if (active) {
      if (!priority) return;
      if (priority <= active.order.priority) {
        if (waiting.length >= 3) return notify("指令队列已满，请稍后再试");
        waiting.push(item);
        waiting.sort((a,b) => b.priority - a.priority);
        return notify("指令已排队 · " + waiting.length);
      }
      if (active.order.priority) notify("紧急指令已替换上一条指令");
      active.controller.abort();
    }
    void launch(item);
  }
  return {submit, cancel};
}
