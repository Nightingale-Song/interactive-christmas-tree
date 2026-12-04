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

  /**
   * 捏合判据（两条，任一成立即判定为捏合）
   *
   * 1) 距离很近：pinchDist < 0.42，情况明确
   * 2) 食指没伸直 + 距离不算远：pinchDist < 0.75 && !indexUp
   *    捏合时食指是弯的，这是与「张开五指」最关键的区别
   *
   * 原实现只有 (1)，阈值偏紧；真人捏合常落在 0.4~0.7，
   * 一旦落空就掉进后面的 open 分支，表现就是「一捏就炸裂」。
   */
  const pinchByPinchDist = pinchDist < 0.42;
  const pinchByGeometry = pinchDist < 0.75 && !indexUp;
  const isPinch = pinchByPinchDist || pinchByGeometry;

  /**
   * 张开五指判据
   *
   * 除了「四指都伸直且拇指外张」，额外要求拇指与食指明显分开。
   * 张开时两者距离通常很开（pinchDist 常 > 1.1），
   * 而捏合时无论如何都 < 1.0。
   * 这条约束让 open 与 pinch 不再在边界上互相抢。
   */
  const openThumbApart = pinchDist > 1.0;
  const isOpenStrict = extendedCount === 4 && thumbOut && openThumbApart;

  let label: GestureLabel = 'none';
  let confidence = 0.78;

  if (isPinch) {
    label = 'pinch';
    // 距离越近置信度越高；几何判据略降权，避免和张开争夺时过于激进
    const byDist = Math.min(0.95, 0.72 + (0.42 - Math.min(pinchDist, 0.42)));
    confidence = pinchByPinchDist ? byDist : 0.74;
  } else if (extendedCount === 0 && !thumbOut) {
    label = 'fist';
    confidence = 0.88;
  } else if (isOpenStrict) {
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
  } else if (extendedCount >= 3 && openThumbApart) {
    // 兜底分支同样要求拇指与食指分开，否则宁可不判定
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

    // 只要有手就跟踪趋势，不限定 pinch 标签，
    // 避免误判成 open 时打断翻面（详见方法注释）
    const currentPinchTrend = this.updatePinchTrend(true);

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
   * 触发条件用「手在画面里」而不是「识别为 pinch」，原因：
   * 捏合动作在低分辨率摄像头下常被误判成 open（其余三指半伸），
   * 如果趋势检测也跟着 pinch 标签一起中断，一次误判就会打断翻面流程，
   * 用户体感是「翻一下就卡住、再捏没反应」。
   *
   * 所以只要有手（reading 非空）就持续跟踪距离变化，
   * 让翻面不受单帧标签抖动的影响。
   */
  private updatePinchTrend(handVisible: boolean): -1 | 0 | 1 {
    if (!handVisible) {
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
