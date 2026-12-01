import { describe, it, expect } from 'vitest';
import {
  normalizeWhiteboardMathOutput,
  computeStrokesBounds,
  shouldAcceptPointerEvent,
  computeTwoFingerMidY,
  isLikelyPalmTouch,
} from '../src/lib/whiteboardOcr';

describe('Whiteboard KaTeX OCR & Stylus Palm Rejection (Phase 3, Feature #9A + #9B)', () => {
  it('normalizes LaTeX delimiters and strips outer markdown fences while preserving tables', () => {
    const raw = [
      '```markdown',
      'Quadratic formula: \\(x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}\\)',
      '\\[E = mc^2\\]',
      '| Var | Unit |',
      '| --- | --- |',
      '| F | N |',
      '```',
    ].join('\n');

    const clean = normalizeWhiteboardMathOutput(raw);
    expect(clean).not.toContain('```');
    expect(clean).toContain('$x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$');
    expect(clean).toContain('$$\nE = mc^2\n$$');
    expect(clean).toContain('| F | N |');
  });

  it('computes accurate bounding boxes for drawable strokes and ignores erasers', () => {
    expect(computeStrokesBounds([])).toBeNull();
    expect(computeStrokesBounds([{ tool: 'eraser', points: [{ x: 1, y: 2 }] }])).toBeNull();

    const box = computeStrokesBounds([
      { tool: 'pen', points: [{ x: 10, y: 20 }, { x: 85, y: 50 }] },
      { tool: 'pen', points: [{ x: 30, y: 95 }] },
    ]);
    expect(box).toEqual({ minX: 10, minY: 20, maxX: 85, maxY: 95, width: 75, height: 75 });
  });

  it('blocks palm/finger touch events when stylusOnly is enabled while allowing pen and mouse', () => {
    expect(shouldAcceptPointerEvent({ pointerType: 'touch' }, true)).toBe(false);
    expect(shouldAcceptPointerEvent({ pointerType: 'pen' }, true)).toBe(true);
    expect(shouldAcceptPointerEvent({ pointerType: 'mouse' }, true)).toBe(true);
    expect(shouldAcceptPointerEvent({ pointerType: 'touch' }, false)).toBe(true);
  });

  it('computes two-finger vertical midpoint for touch scrolling in Annotate mode', () => {
    expect(computeTwoFingerMidY(new Map())).toBeNull();
    expect(computeTwoFingerMidY(new Map([[1, { clientX: 10, clientY: 100 }]]))).toBeNull();
    const map = new Map([
      [1, { clientX: 10, clientY: 100 }],
      [2, { clientX: 50, clientY: 180 }],
    ]);
    expect(computeTwoFingerMidY(map)).toBe(140);
  });

  it('distinguishes large resting palms from fingertip touches for safe 1-finger scroll', () => {
    expect(isLikelyPalmTouch({ pointerType: 'touch', width: 40, height: 42 })).toBe(true);
    expect(isLikelyPalmTouch({ pointerType: 'touch', width: 12, height: 14 })).toBe(false);
    expect(isLikelyPalmTouch({ pointerType: 'pen', width: 40, height: 40 })).toBe(false);
    expect(isLikelyPalmTouch({ pointerType: 'mouse', width: 40, height: 40 })).toBe(false);
  });
});
