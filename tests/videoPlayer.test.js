import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  parseTimeParam,
  parseVideoSource,
  buildSeekEmbedUrl,
  buildYoutubeCommand,
  buildYoutubeListeningHandshake,
  parseVideoBatchInput,
  extractVideoLinksFromMarkdown,
  clampLoopRange,
} from '../src/lib/videoPlayer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

describe('In-App Study Video Player (v4.0.2)', () => {
  it('parses YouTube watch, youtu.be, shorts, live, and t= timestamps into privacy-enhanced embeds', () => {
    const a = parseVideoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s');
    expect(a.kind).toBe('iframe');
    expect(a.provider).toBe('youtube');
    expect(a.videoId).toBe('dQw4w9WgXcQ');
    expect(a.startSeconds).toBe(90);
    expect(a.embedUrl).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&rel=0&modestbranding=1&playsinline=1&start=90'
    );

    const b = parseVideoSource('https://youtu.be/dQw4w9WgXcQ?t=45');
    expect(b.provider).toBe('youtube');
    expect(b.startSeconds).toBe(45);

    const c = parseVideoSource('https://www.youtube.com/shorts/abcdefghijk');
    expect(c.provider).toBe('youtube');
    expect(c.videoId).toBe('abcdefghijk');

    const d = parseVideoSource('https://youtube.com/live/abcdefghijk');
    expect(d.provider).toBe('youtube');
    expect(d.videoId).toBe('abcdefghijk');
  });

  it('parses Google Drive, Vimeo, Loom, Dailymotion, and Streamable URLs', () => {
    const drive = parseVideoSource('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view?usp=sharing');
    expect(drive.provider).toBe('gdrive');
    expect(drive.embedUrl).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/preview');

    const vimeo = parseVideoSource('https://vimeo.com/123456789#t=12s');
    expect(vimeo.provider).toBe('vimeo');
    expect(vimeo.embedUrl).toBe('https://player.vimeo.com/video/123456789#t=12s');

    const loom = parseVideoSource('https://www.loom.com/share/abc123def456');
    expect(loom.provider).toBe('loom');
    expect(loom.embedUrl).toBe('https://www.loom.com/embed/abc123def456');

    const dm = parseVideoSource('https://dai.ly/x8abcde');
    expect(dm.provider).toBe('dailymotion');
    expect(dm.embedUrl).toBe('https://www.dailymotion.com/embed/video/x8abcde');

    const st = parseVideoSource('https://streamable.com/xyz123');
    expect(st.provider).toBe('streamable');
    expect(st.embedUrl).toBe('https://streamable.com/e/xyz123');
  });

  it('routes direct media URLs and VLC-style forceDirect streams to the custom player, with generic https fallback', () => {
    const mp4 = parseVideoSource('https://cdn.school.edu/lectures/week1.mp4?token=abc');
    expect(mp4.kind).toBe('direct');
    expect(mp4.supportsCustomControls).toBe(true);
    expect(mp4.supportsFrameCapture).toBe(true);

    const m3u8 = parseVideoSource('https://stream.school.edu/live/playlist.m3u8');
    expect(m3u8.kind).toBe('direct');

    const forced = parseVideoSource('https://media.example.org/stream?id=42', { forceDirect: true });
    expect(forced.kind).toBe('direct');
    expect(forced.provider).toBe('stream');

    const generic = parseVideoSource('https://example.org/lecture-embed');
    expect(generic.kind).toBe('iframe');
    expect(generic.provider).toBe('web');
  });

  it('rejects empty strings and unsafe URL schemes (javascript:, file:, data:)', () => {
    expect(parseVideoSource('')).toBeNull();
    expect(parseVideoSource('not a url')).toBeNull();
    expect(parseVideoSource('javascript:alert(1)')).toBeNull();
    expect(parseVideoSource('file:///C:/lecture.mp4')).toBeNull();
    expect(parseVideoSource('data:text/html,<script>alert(1)</script>')).toBeNull();
  });

  it('parses time params, builds seek URLs / YouTube commands, and validates A-B loop ranges', () => {
    expect(parseTimeParam('1h2m3s')).toBe(3723);
    expect(parseTimeParam('04:12')).toBe(252);
    expect(parseTimeParam('90s')).toBe(90);

    const yt = parseVideoSource('https://youtu.be/dQw4w9WgXcQ');
    expect(buildSeekEmbedUrl(yt, 125)).toContain('start=125&autoplay=1');
    expect(buildYoutubeCommand('seekTo', [125, true])).toBe(
      '{"event":"command","func":"seekTo","args":[125,true]}'
    );

    expect(clampLoopRange(10, 25, 100)).toEqual({ start: 10, end: 25 });
    expect(clampLoopRange(10, 10.2, 100)).toBeNull();
    expect(clampLoopRange(15, 10, 100)).toBeNull();
  });

  it('lazy-loads VideoPlayerDock inside NoteEditor without inflating the cold-start bundle', () => {
    const editorSrc = fs.readFileSync(path.join(root, 'src/components/NoteEditor.jsx'), 'utf8');
    expect(editorSrc).toContain("lazy(() => import('./VideoPlayerDock'))");
    expect(editorSrc).not.toMatch(/^import\s+VideoPlayerDock\s+from/m);
  });

  it('supports YouTube playlists, listening handshake, batch URL paste, and note-link extraction', () => {
    const pl = parseVideoSource('https://www.youtube.com/playlist?list=PL1234567890abcdef');
    expect(pl.provider).toBe('youtube');
    expect(pl.playlistId).toBe('PL1234567890abcdef');
    expect(pl.embedUrl).toContain('videoseries?list=PL1234567890abcdef');

    const vidInPl = parseVideoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef');
    expect(vidInPl.embedUrl).toContain('list=PL1234567890abcdef');

    expect(buildYoutubeListeningHandshake()).toBe('{"event":"listening","id":1,"channel":"widget"}');

    const batch = parseVideoBatchInput(
      'https://youtu.be/dQw4w9WgXcQ\nnot-a-url\nhttps://youtu.be/dQw4w9WgXcQ\nhttps://cdn.school.edu/lec2.mp4,'
    );
    expect(batch).toHaveLength(2);
    expect(batch[0].url).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(batch[1].source.kind).toBe('direct');

    const md = [
      '# CS Lecture',
      '- Watch [Part 1](https://youtu.be/dQw4w9WgXcQ)',
      '- Slides: https://example.com/syllabus.pdf',
      '- Recording: https://cdn.school.edu/week2.mp4',
      '- Drive: https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view',
    ].join('\n');
    const extracted = extractVideoLinksFromMarkdown(md);
    expect(extracted.map(x => x.source.provider)).toEqual(['youtube', 'stream', 'gdrive']);
    expect(extracted[0].label).toBe('Part 1');
  });
});
