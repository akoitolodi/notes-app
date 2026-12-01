import { describe, it, expect } from 'vitest';
import { isClipUrl, extractWebArticle } from '../src/lib/webClipper';

describe('1-Tap Web-to-Note Clipper (Phase 3, Feature #7)', () => {
  it('validates single http(s) URLs and rejects plain text or unsafe schemes', () => {
    expect(isClipUrl('https://developer.mozilla.org/en-US/docs/Web/JavaScript')).toBe(true);
    expect(isClipUrl('http://example.com/syllabus')).toBe(true);
    expect(isClipUrl('javascript:alert(1)')).toBe(false);
    expect(isClipUrl('Just some notes\nwith two lines')).toBe(false);
    expect(isClipUrl('')).toBe(false);
  });

  it('extracts title, strips nav/footer/scripts, prefers <article>, and outputs clean Markdown', () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>Big-O Cheat Sheet | CS Docs</title>
          <meta property="og:title" content="Big-O Complexity Guide" />
        </head>
        <body>
          <nav><a href="/home">Home Menu</a></nav>
          <article>
            <h1>Big-O Complexity Guide</h1>
            <p>Binary search runs in <strong>O(log n)</strong> time on sorted arrays. This article explains why halving the search space scales cleanly to millions of items.</p>
            <script>alert('noise')</script>
          </article>
          <footer>Copyright 2026</footer>
        </body>
      </html>`;

    const res = extractWebArticle(html, 'https://csdocs.example.com/big-o');
    expect(res.title).toBe('Big-O Complexity Guide');
    expect(res.markdown).toContain('Source: [csdocs.example.com](https://csdocs.example.com/big-o)');
    expect(res.markdown).toContain('**O(log n)**');
    expect(res.markdown).not.toContain('Home Menu');
    expect(res.markdown).not.toContain('Copyright 2026');
    expect(res.markdown).not.toContain('alert');
  });
});
