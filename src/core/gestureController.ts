import { GestureLabel } from '../types';
import { OneEuroFilter } from './oneEuro';

export interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

export interface RawGestureReading {
  label: GestureLabel;
  confidence: number;
  palmX: number;
  palmY: number;
  pinchDist: number;
}

export interface FilteredGestureOutput {
  committedLabel: GestureLabel;
  rawLabel: GestureLabel;
  confidence: number;
  palmX: number;
  palmY: number;
  pinchDist: number;
  justCommitted: boolean;
  /**
   * 捏合距离的变化方向。
   *
   * 用「方向」而不是「动作次数」来驱动翻面，是因为真实捏合时
   * 人手的松放间隔很短（100~200ms），而状态机要求松手满 150ms
   * 才算退出 pinch 状态，导致第二次捏合常被吞掉 —— 表现为翻不动。
   *
   * 方向信号连续、不依赖状态机重新提交，捏紧/松开各对应翻向一面。
   * -1 = 正在捏紧（距离明显变小）
   *  1 = 正在张开（距离明显变大）
   *  0 = 无显著变化
   */
  pinchTrend: -1 | 0 | 1;
}

/**
 * Classify 21 MediaPipe hand landmarks into semantic gestures.
 */
export function classifyHandLandmarks(landmarks: HandLandmark[]): RawGestureReading {
  const wrist = landmarks[0];
  const thumbTip = landmarks[4];
  const indexMcp = landmarks[5];
  const indexPip = landmarks[6];
  const indexTip = landmarks[8];
  const middlePip = landmarks[10];
  const middleTip = landmarks[12];
  const ringPip = landmarks[14];
  const ringTip = landmarks[16];
  const pinkyMcp = landmarks[17];
  const pinkyPip = landmarks[18];
  const pinkyTip = landmarks[20];

  const dist2D = (a: HandLandmark, b: HandLandmark) =>
    Math.hypot(a.x - b.x, a.y - b.y);

  const palmWidth = Math.max(dist2D(indexMcp, pinkyMcp), 0.05);
  const palmX = (wrist.x + indexMcp.x + pinkyMcp.x) / 3;
  const palmY = (wrist.y + indexMcp.y + pinkyMcp.y) / 3;

  const isFingerExtended = (tip: HandLandmark, pip: HandLandmark) =>
    dist2D(tip, wrist) > dist2D(pip, wrist) + palmWidth * 0.16;

  const indexUp = isFingerExtended(indexTip, indexPip);
  const middleUp = isFingerExtended(middleTip, middlePip);
  const ringUp = isFingerExtended(ringTip, ringPip);
  const pinkyUp = isFingerExtended(pinkyTip, pinkyPip);
  const thumbOut = dist2D(thumbTip, pinkyMcp) > palmWidth * 0.95;

  const pinchDist = dist2D(thumbTip, indexTip) / palmWidth;
  const extendedCount =
    (indexUp ? 1 : 0) + (middleUp ? 1 : 0) + (ringUp ? 1 : 0) + (pinkyUp ? 1 : 0);

  let label: GestureLabel = 'none';
  let confidence = 0.78;

  if (pinchDist < 0.42 && (middleUp || ringUp || !indexUp)) {
    label = 'pinch';
    confidence = Math.min(0.95, 0.72 + (0.42 - pinchDist));
  } else if (extendedCount === 0 && !thumbOut) {
    label = 'fist';
    confidence = 0.88;
  } else if (extendedCount === 4 && thumbOut) {
    label = 'open';
    confidence = 0.9;
  } else if (indexUp && !middleUp && !ringUp && !pinkyUp) {
    label = 'one';
    confidence = 0.84;
  } else if (indexUp && middleUp && !ringUp && !pinkyUp) {
    label = 'two';
    confidence = 0.85;
  } else if (indexUp && middleUp && ringUp && !pinkyUp) {
    label = 'three';
    confidence = 0.82;
  } else if (extendedCount >= 3) {
    label = 'open';
    confidence = 0.7;
  } else if (extendedCount <= 1) {
    label = 'fist';
    confidence = 0.62;
  }

  return {
    label,
    confidence,
    palmX: 1 - palmX, // mirror horizontally for intuitive webcam control
    palmY,
    pinchDist,
  };
}

/**
 * Hysteresis FSM + One Euro filter to prevent flickering and ghost triggers.
 */
export class GestureController {
  private palmXFilter = new OneEuroFilter(1.2, 2.0);
  private palmYFilter = new OneEuroFilter(1.2, 2.0);
  private pinchFilter = new OneEuroFilter(0.9, 0.45);

  private committed: GestureLabel = 'none';
  private candidate: GestureLabel = 'none';
  private candidateStartMs = 0;
  private lastSeenHandMs = 0;
  private cooldownUntilMs = 0;

  private readonly enterConf = 0.55;
  private readonly exitConf = 0.34;
  private readonly enterHoldMs = 170;
  private readonly exitHoldMs = 150;
  private readonly cooldownMs = 260;
  private readonly lostResetMs = 240;

  private lastPalmX = 0.5;
  private lastPalmY = 0.5;
  private lastPinch = 1.0;

  /**
   * 捏合趋势检测状态。
   *
   * 思路：跟踪捏合距离的「极值点」。当距离从极大值明显收紧，
   * 记为一次「捏紧」；从极小值明显张开，记为一次「松开」。
   * 每次到达极值只触发一次，中间不需要松手离开手势状态。
   *
   * 相比「松手再捏」，这样即使手一直保持捏合姿态、
   * 只是力度变化，也能稳定地来回翻面。
   */
  private pinchMinSeen = Infinity;
  private pinchMaxSeen = -Infinity;
  private pinchTrend: -1 | 0 | 1 = 0;
  // 触发一次后必须反向越过这个幅度才允许再次触发，避免抖动
  private readonly pinchTrendHysteresis = 0.16;

  update(reading: RawGestureReading | null, nowMs: number): FilteredGestureOutput {
    if (!reading) {
      if (nowMs - this.lastSeenHandMs > this.lostResetMs) {
        this.palmXFilter.reset();
        this.palmYFilter.reset();
        this.pinchFilter.reset();
        // 手离开画面后重置趋势跟踪，下次靠近重新基线
        this.pinchMinSeen = Infinity;
        this.pinchMaxSeen = -Infinity;
        this.pinchTrend = 0;
      }
      if (this.committed !== 'none' && nowMs - this.lastSeenHandMs > this.exitHoldMs) {
        this.committed = 'none';
        this.candidate = 'none';
        this.cooldownUntilMs = nowMs + this.cooldownMs;
      }
      return {
        committedLabel: this.committed,
        rawLabel: 'none',
        confidence: 0,
        palmX: this.lastPalmX,
        palmY: this.lastPalmY,
        pinchDist: this.lastPinch,
        justCommitted: false,
        pinchTrend: 0,
      };
    }

    this.lastSeenHandMs = nowMs;
    this.lastPalmX = this.palmXFilter.filter(reading.palmX, nowMs);
    this.lastPalmY = this.palmYFilter.filter(reading.palmY, nowMs);
    this.lastPinch = this.pinchFilter.filter(reading.pinchDist, nowMs);

    // 只有处于捏合姿态时才跟踪趋势，避免其他手势的数值波动误触发
    const currentPinchTrend = this.updatePinchTrend(reading.label === 'pinch');

    let justCommitted = false;

    if (reading.confidence < this.exitConf) {
      // Confidence too low: hold current committed state without jitter switching
      return {
        committedLabel: this.committed,
        rawLabel: reading.label,
        confidence: reading.confidence,
        palmX: this.lastPalmX,
        palmY: this.lastPalmY,
        pinchDist: this.lastPinch,
        justCommitted: false,
        pinchTrend: currentPinchTrend,
      };
    }

    if (reading.label !== this.committed) {
      const requiredHold = reading.label === 'none' ? this.exitHoldMs : this.enterHoldMs;
      const canEnter =
        reading.label === 'none' ||
        (reading.confidence >= this.enterConf && nowMs >= this.cooldownUntilMs);

      if (canEnter) {
        if (this.candidate !== reading.label) {
          this.candidate = reading.label;
          this.candidateStartMs = nowMs;
        } else if (nowMs - this.candidateStartMs >= requiredHold) {
          if (reading.label === 'none' && this.committed !== 'none') {
            this.cooldownUntilMs = nowMs + this.cooldownMs;
          }
          this.committed = reading.label;
          this.candidate = reading.label;
          justCommitted = true;
        }
      }
    } else {
      this.candidate = this.committed;
      this.candidateStartMs = nowMs;
    }

    return {
      committedLabel: this.committed,
      rawLabel: reading.label,
      confidence: reading.confidence,
      palmX: this.lastPalmX,
      palmY: this.lastPalmY,
      pinchDist: this.lastPinch,
      justCommitted,
      pinchTrend: currentPinchTrend,
    };
  }

  /**
   * 跟踪捏合距离的极值，识别「捏紧 / 张开」两个方向。
   *
   * 只在捏合姿态下工作。思路：
   *   - 记录历史最小值和最大值
   *   - 当前值相对极值反向变化超过滞后阈值时，判定为一次方向动作
   *   - 触发后重置极值，必须反向到另一个极值才能再次触发
   *
   * 这样手不必离开画面或退出捏合状态，靠力度变化就能来回翻面。
   */
  private updatePinchTrend(isPinching: boolean): -1 | 0 | 1 {
    if (!isPinching) {
      this.pinchTrend = 0;
      this.pinchMinSeen = Infinity;
      this.pinchMaxSeen = -Infinity;
      return 0;
    }

    const d = this.lastPinch;
    if (d < this.pinchMinSeen) this.pinchMinSeen = d;
    if (d > this.pinchMaxSeen) this.pinchMaxSeen = d;

    // 从极大值明显收紧 → 捏紧方向
    if (this.pinchMaxSeen - d > this.pinchTrendHysteresis) {
      if (this.pinchTrend !== -1) {
        this.pinchTrend = -1;
        // 记下这个新低点作为下次判断的参照，避免反复触发
        this.pinchMinSeen = d;
        this.pinchMaxSeen = d;
        return -1;
      }
    }

    // 从极小值明显张开 → 张开方向
    if (d - this.pinchMinSeen > this.pinchTrendHysteresis) {
      if (this.pinchTrend !== 1) {
        this.pinchTrend = 1;
        this.pinchMinSeen = d;
        this.pinchMaxSeen = d;
        return 1;
      }
    }

    return 0;
  }

  reset(): void {
    this.palmXFilter.reset();
    this.palmYFilter.reset();
    this.pinchFilter.reset();
    this.committed = 'none';
    this.candidate = 'none';
    this.candidateStartMs = 0;
    this.cooldownUntilMs = 0;
    this.pinchMinSeen = Infinity;
    this.pinchMaxSeen = -Infinity;
    this.pinchTrend = 0;
  }
}
