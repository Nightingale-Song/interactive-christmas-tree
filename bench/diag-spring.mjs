/**
 * 验证翻转弹簧在不同帧率下是否稳定。
 * 直接复现场景里的数值积分，检查 flipCurrent 能否收敛到 PI 且不震荡。
 */
const STIFFNESS = 140;
const DAMPING = 16;

function simulate(dt, target, steps, label) {
  let cur = 0, vel = 0;
  const trace = [];
  for (let i = 0; i < steps; i++) {
    const force = (target - cur) * STIFFNESS;
    vel += (force - vel * DAMPING) * dt;
    cur += vel * dt;
    if (i < 8 || i % 10 === 0) trace.push({ i, cur: +cur.toFixed(3), vel: +vel.toFixed(3) });
  }
  const overshoot = (v) => v / target;
  let maxVal = 0;
  // 重新跑一遍取极值
  cur = 0; vel = 0;
  for (let i = 0; i < steps; i++) {
    const force = (target - cur) * STIFFNESS;
    vel += (force - vel * DAMPING) * dt;
    cur += vel * dt;
    if (Math.abs(cur) > Math.abs(maxVal)) maxVal = cur;
  }
  return {
    label,
    dt,
    finalValue: +cur.toFixed(4),
    converged: Math.abs(cur - target) < 0.01,
    maxOvershootRatio: +overshoot(maxVal).toFixed(3),
    trace: trace.slice(0, 10),
  };
}

const results = [];
// 60fps
results.push(simulate(1/60, Math.PI, 300, '60fps'));
// 30fps
results.push(simulate(1/30, Math.PI, 200, '30fps'));
// 15fps
results.push(simulate(1/15, Math.PI, 120, '15fps'));
// 场景里 dt 被 clamp 到 0.05（20fps 下限）
results.push(simulate(0.05, Math.PI, 100, 'dt=0.05 (clamped max)'));

console.log(JSON.stringify(results.map(r => ({
  label: r.label,
  dt: +r.dt.toFixed(4),
  finalValue: r.finalValue,
  target: +Math.PI.toFixed(4),
  converged: r.converged,
  maxOvershootRatio: r.maxOvershootRatio,
})), null, 2));

console.log('\n=== 稳定性判据 ===');
for (const r of results) {
  // 显式欧拉的稳定条件：dt < 2/omega, omega = sqrt(k)
  const omega = Math.sqrt(STIFFNESS);
  const critical = 2 / omega;
  console.log(`${r.label}: dt=${r.dt.toFixed(4)}, 临界dt=${critical.toFixed(4)}, ${r.dt < critical ? '稳定' : '不稳定'}`);
}

console.log('\n=== 关键发现 ===');
console.log('阻尼比 ζ =', (DAMPING / (2 * Math.sqrt(STIFFNESS))).toFixed(3));
console.log('ζ < 1 为欠阻尼，会震荡。ζ≈0.676 属于震荡较明显但能收敛。');
const worst = results.find(r => !r.converged);
if (worst) {
  console.log(`最差情况 ${worst.label}: 最终值 ${worst.finalValue}，未收敛到 ${Math.PI.toFixed(4)}`);
} else {
  console.log('所有帧率下都能收敛。');
}
