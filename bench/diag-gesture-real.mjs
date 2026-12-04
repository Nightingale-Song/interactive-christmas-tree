/**
 * 模拟真实捏合的连续性：手不离开画面，只是松一下再捏。
 * 检查 FSM 是否会因为「手一直在画面里」而不重新提交。
 */
import { readFileSync } from 'node:fs';

// 直接内联一份 GestureController 的等价逻辑做对照（与源码一致）
function makeController() {
  const enterConf = 0.55, exitConf = 0.34, enterHoldMs = 170, exitHoldMs = 150, cooldownMs = 260, lostResetMs = 240;
  let committed = 'none', candidate = 'none', candidateStartMs = 0, lastSeenHandMs = 0, cooldownUntilMs = 0;
  return {
    update(reading, nowMs) {
      if (!reading) {
        if (committed !== 'none' && nowMs - lastSeenHandMs > exitHoldMs) {
          committed = 'none'; candidate = 'none'; cooldownUntilMs = nowMs + cooldownMs;
        }
        return { committedLabel: committed, justCommitted: false, rawLabel: 'none' };
      }
      lastSeenHandMs = nowMs;
      let justCommitted = false;
      if (reading.confidence < exitConf) {
        return { committedLabel: committed, justCommitted: false, rawLabel: reading.label };
      }
      if (reading.label !== committed) {
        const requiredHold = reading.label === 'none' ? exitHoldMs : enterHoldMs;
        const canEnter = reading.label === 'none' || (reading.confidence >= enterConf && nowMs >= cooldownUntilMs);
        if (canEnter) {
          if (candidate !== reading.label) { candidate = reading.label; candidateStartMs = nowMs; }
          else if (nowMs - candidateStartMs >= requiredHold) {
            if (reading.label === 'none' && committed !== 'none') cooldownUntilMs = nowMs + cooldownMs;
            committed = reading.label; candidate = reading.label; justCommitted = true;
          }
        }
      } else { candidate = committed; candidateStartMs = nowMs; }
      return { committedLabel: committed, justCommitted, rawLabel: reading.label };
    }
  };
}

const PINCH = { label: 'pinch', confidence: 0.9 };
const OPEN = { label: 'open', confidence: 0.85 };   // 松手但手还在画面 → 被识别成张开
const NONE = null;                                  // 手离开画面

function run(name, sequence) {
  const g = makeController();
  const commits = [];
  let t = 1000;
  for (const [state, ms] of sequence) {
    const steps = Math.round(ms / 16);
    for (let i = 0; i < steps; i++) {
      t += 16;
      const r = g.update(state, t);
      if (r.justCommitted) commits.push({ label: r.committedLabel, t, afterMs: 0 });
    }
  }
  return { name, pinchCommits: commits.filter(c => c.label === 'pinch').length, all: commits.map(c => c.label) };
}

const scenarios = [
  ['手完全离开画面再捏', [[PINCH, 600], [NONE, 500], [PINCH, 600], [NONE, 500], [PINCH, 600]]],
  ['手不离开，松成张开再捏', [[PINCH, 600], [OPEN, 500], [PINCH, 600], [OPEN, 500], [PINCH, 600]]],
  ['松手很短暂(100ms)就重捏', [[PINCH, 600], [NONE, 100], [PINCH, 600], [NONE, 100], [PINCH, 600]]],
  ['松手 200ms 就重捏', [[PINCH, 600], [NONE, 200], [PINCH, 600], [NONE, 200], [PINCH, 600]]],
  ['一直捏着不放', [[PINCH, 3000]]],
];

const results = scenarios.map(([n, s]) => run(n, s));
console.log(JSON.stringify(results, null, 2));

console.log('\n=== 分析 ===');
for (const r of results) {
  console.log(`${r.name}: 触发 ${r.pinchCommits} 次捏合 → ${r.all.join(' / ')}`);
}
