/**
 * 枚举手工构造的 21 点手部关键点，测试分类器的判定边界。
 * 目标：确认「捏合姿态被误判为 open」的具体条件。
 */
import { readFileSync } from 'node:fs';

// 复刻源码里的判定逻辑（与 gestureController.ts 保持一致）
function classify(lm) {
  const dist2D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const wrist = lm[0], thumbTip = lm[4], indexMcp = lm[5], indexPip = lm[6], indexTip = lm[8];
  const middlePip = lm[10], middleTip = lm[12], ringPip = lm[14], ringTip = lm[16];
  const pinkyMcp = lm[17], pinkyPip = lm[18], pinkyTip = lm[20];

  const palmWidth = Math.max(dist2D(indexMcp, pinkyMcp), 0.05);
  const isExt = (tip, pip) => dist2D(tip, wrist) > dist2D(pip, wrist) + palmWidth * 0.16;
  const indexUp = isExt(indexTip, indexPip);
  const middleUp = isExt(middleTip, middlePip);
  const ringUp = isExt(ringTip, ringPip);
  const pinkyUp = isExt(pinkyTip, pinkyPip);
  const thumbOut = dist2D(thumbTip, pinkyMcp) > palmWidth * 0.95;
  const pinchDist = dist2D(thumbTip, indexTip) / palmWidth;
  const extendedCount = (indexUp?1:0)+(middleUp?1:0)+(ringUp?1:0)+(pinkyUp?1:0);

  const pinchByPinchDist = pinchDist < 0.42;
  const pinchByGeometry = pinchDist < 0.75 && !indexUp;
  const isPinch = pinchByPinchDist || pinchByGeometry;
  const openThumbApart = pinchDist > 1.0;
  const isOpenStrict = extendedCount === 4 && thumbOut && openThumbApart;
  let label = 'none', confidence = 0.78;
  if (isPinch) {
    label = 'pinch';
    const byDist = Math.min(0.95, 0.72 + (0.42 - Math.min(pinchDist, 0.42)));
    confidence = pinchByPinchDist ? byDist : 0.74;
  }
  else if (extendedCount === 0 && !thumbOut) { label='fist'; confidence=0.88; }
  else if (isOpenStrict) { label='open'; confidence=0.9; }
  else if (indexUp && !middleUp && !ringUp && !pinkyUp) { label='one'; confidence=0.84; }
  else if (indexUp && middleUp && !ringUp && !pinkyUp) { label='two'; confidence=0.85; }
  else if (indexUp && middleUp && ringUp && !pinkyUp) { label='three'; confidence=0.82; }
  else if (extendedCount >= 3 && openThumbApart) { label='open'; confidence=0.7; }
  else if (extendedCount <= 1) { label='fist'; confidence=0.62; }

  return { label, confidence, pinchDist: +pinchDist.toFixed(3), extendedCount, thumbOut,
           fingers: { indexUp, middleUp, ringUp, pinkyUp } };
}

/**
 * 构造一个参数化的手：可调拇指-食指距离、各手指伸展程度。
 * 坐标系：手腕在下方 (0.5, 0.9)，手指向上。
 */
function makeHand({ thumbIndexDist = 0.25, extendIndex = 1, extendMiddle = 1, extendRing = 1, extendPinky = 1, thumbSpread = 0.6 }) {
  const wrist = { x: 0.5, y: 0.9, z: 0 };
  const lm = new Array(21).fill(null).map(() => ({ x: 0.5, y: 0.9, z: 0 }));

  lm[0] = wrist;
  // MCP 位置（掌指关节）：形成掌宽
  const mcpY = 0.62;
  lm[5] = { x: 0.42, y: mcpY, z: 0 };   // index MCP
  lm[9] = { x: 0.48, y: mcpY - 0.01, z: 0 };
  lm[13] = { x: 0.54, y: mcpY - 0.005, z: 0 };
  lm[17] = { x: 0.60, y: mcpY + 0.01, z: 0 };  // pinky MCP

  // 手指：PIP 在 MCP 上方一点，TIP 按伸展程度向上延伸
  const setFinger = (mcpIdx, pipIdx, tipIdx, extend) => {
    const mcp = lm[mcpIdx];
    const pipY = mcp.y - 0.06;
    lm[pipIdx] = { x: mcp.x, y: pipY, z: 0 };
    const tipY = pipY - 0.06 * extend;
    lm[tipIdx] = { x: mcp.x, y: tipY, z: 0 };
  };
  setFinger(5, 6, 8, extendIndex);
  setFinger(9, 10, 12, extendMiddle);
  setFinger(13, 14, 16, extendRing);
  setFinger(17, 18, 20, extendPinky);

  const rawLm = lm;

  // 拇指：从手腕附近伸出。
  // thumbIndexDist 表示「拇指尖到食指尖」的实际距离（相对掌宽归一化后的绝对值坐标）。
  // 为了让这个参数真正控制两者距离，把拇指尖放在食指尖旁边固定偏移处。
  const itip = rawLm[8];
  lm[1] = { x: 0.44, y: 0.85, z: 0 };
  lm[2] = { x: 0.40, y: 0.80, z: 0 };
  lm[3] = { x: itip.x - 0.02, y: itip.y + thumbIndexDist * 0.7, z: 0 };
  lm[4] = { x: itip.x - thumbSpread * 0.05, y: itip.y + thumbIndexDist, z: 0 };

  return lm;
}

const cases = [];
// 典型捏合：拇指食指靠近（0.08），其余三指半伸（extend=0.5，不算完全伸展）
for (const midExt of [0, 0.3, 0.5, 0.8, 1]) {
  for (const tid of [0.05, 0.10, 0.18, 0.25, 0.35]) {
    const lm = makeHand({ thumbIndexDist: tid, extendIndex: 0.6, extendMiddle: midExt, extendRing: midExt, extendPinky: midExt });
    const r = classify(lm);
    cases.push({ tid, midExt, ...r });
  }
}

console.log('=== 捏合姿态在各参数下的判定 ===\n');
console.log('tid=拇指食指距离  midExt=其余三指伸展度\n');
for (const c of cases) {
  const flag = c.label === 'open' ? '  ← 误判为 open！' : (c.label === 'pinch' ? '  ✓' : '');
  console.log(`tid=${String(c.tid).padEnd(5)} midExt=${String(c.midExt).padEnd(4)} → ${c.label.padEnd(6)} (conf=${c.confidence.toFixed(2)}, pinchDist=${c.pinchDist}, ext=${c.extendedCount}, thumbOut=${c.thumbOut})${flag}`);
}

const misjudged = cases.filter(c => c.label === 'open');
console.log(`\n=== 统计 ===`);
console.log(`总用例: ${cases.length}`);
console.log(`判为 open 的: ${misjudged.length} （${(misjudged.length/cases.length*100).toFixed(0)}%）`);
console.log(`判为 pinch 的: ${cases.filter(c=>c.label==='pinch').length}`);
console.log('\n误判为 open 的参数组合:');
misjudged.forEach(c => console.log(`  tid=${c.tid}, midExt=${c.midExt}, pinchDist=${c.pinchDist}, extendedCount=${c.extendedCount}, thumbOut=${c.thumbOut}`));
