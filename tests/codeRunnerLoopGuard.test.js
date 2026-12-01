import { describe, it, expect } from 'vitest';
import { guardJavaScriptLoops, runJavaScriptLocally } from '../src/lib/codeRunner';

const tickCount = code =>
  (guardJavaScriptLoops(code).split('\n').slice(1).join('\n').match(/__baiTick\(/g) || []).length;

describe('guardJavaScriptLoops (iteration guard)', () => {
  it.each([
    ['simple while(true)', 'while (true) { let x = 1; }'],
    ['nested parentheses in a for condition', 'for (let i = 0; i < Math.min(5, 9) + 1e9; ) { }'],
    ['function call in a while condition', 'let a=[1]; const check=()=>true; while (a.length > 0 && check(1)) { }'],
    ['brace-less while', 'let n = 0; while (true) n++;'],
    ['do-while', 'do { } while (true);'],
    ['for(;;)', 'for (;;) { }'],
    ['a regex containing a quote before the loop', "const r = /'/; while (true) { }"],
  ])('stops an infinite loop: %s', (_label, code) => {
    const res = runJavaScriptLocally(code);
    expect(res.ok).toBe(false);
    expect(res.stderr).toMatch(/Infinite loop stopped/i);
  });

  it('does not change the output of normal loops', () => {
    const run = code => runJavaScriptLocally(code).stdout;
    expect(run('let s=0; for (let i=0;i<5;i++){ s+=i } console.log(s)')).toBe('10');
    expect(run('for (const x of [1,2,3]) { console.log(x) }')).toBe('1\n2\n3');
    expect(run('let n=0; while (n < 5) n++; console.log(n)')).toBe('5');
    expect(run('let n=0; do { n++ } while (n < 3); console.log(n)')).toBe('3');
    expect(run('let c=0; for (let i=0;i<Math.min(3,9);i++){ for(let j=0;j<Math.max(1,2);j++){ c++ } } console.log(c)')).toBe('6');
  });

  it('leaves strings, comments and property names alone', () => {
    expect(tickCount('console.log("while (x) {")')).toBe(0);
    expect(tickCount('// while (true) { }\nconsole.log(1)')).toBe(0);
    expect(tickCount('/* for (;;) { } */ console.log(1)')).toBe(0);
    expect(tickCount('console.log(`for (a) { }`)')).toBe(0);
    expect(tickCount('const o={}; o.for = () => 1; console.log(o.for())')).toBe(0);
  });

  it('adds exactly one tick to a do-while (the do body only)', () => {
    expect(tickCount('do { } while (x);')).toBe(1);
  });
});
