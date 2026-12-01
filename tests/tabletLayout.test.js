import fs from 'node:fs';
import { describe, it, expect } from 'vitest';

describe('Tablet Adaptive Layout & Full-Screen Focus Mode (Feature #10)', () => {
  it('enables 2-pane split layout at 768px+ and supports collapsible full-screen focus mode', () => {
    const appSrc = fs.readFileSync('src/App.jsx', 'utf8');
    const cssSrc = fs.readFileSync('src/styles.css', 'utf8');

    expect(appSrc).toContain("window.matchMedia('(min-width: 768px)')");
    expect(appSrc).toContain('sidebar-collapsed');
    expect(appSrc).toContain('tablet-sidebar-toggle');
    expect(cssSrc).toContain('.split-shell.is-wide.sidebar-collapsed .split-sidebar');
    expect(cssSrc).toContain('@media (min-width: 768px) and (max-width: 1023px)');
  });
});
