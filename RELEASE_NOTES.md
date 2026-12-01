## What's New in Notes by Bai v4.0.2

### 1. In-App Study Video Player (No App Switching)
- **VLC-Style Universal Source Router**: Stream offline local videos (`.mp4`, `.webm`, `.mov`, `.m4v`, `.mkv` via `ObjectURL` — zero IndexedDB bloat) or paste YouTube/playlists, Google Drive, Vimeo, Loom, Dailymotion, Streamable, OneDrive, or direct `.mp4`/`.m3u8` links (with a **Force Direct Stream** toggle).
- **Study Video Queue / Playlist**: Pick multiple local files at once, paste multiple links in one go, or tap **Load video links from note** — with **Prev / Next** controls, a collapsible queue drawer, and automatic advance to the next video.
- **Persistent Study Dock**: Stays mounted across Edit, Read, and Annotate modes with per-note link + resume timestamp saving, collapsible **44px mini-bar** on phones, and toggleable **Side-by-Side Split** on tablets (`>= 768px`).
- **Tactile Study Timeline & Tools**: Custom themed scrubber with clickable `[MM:SS]` bookmark pins, **A-B Loop** for tricky sections, **±10s** double-tap skip, `0.75x–2x` speed, **1-Tap Stamp `[MM:SS]`**, **Inline Clickable `[MM:SS]` Pills** in Read Mode, **Frame Capture** (Snap Slide or **Frame → KaTeX OCR**, respecting Zero-AI Vault), and **Auto-Pause while typing**.

### 2. Fingertip + 2-Finger Touch Scrolling in Annotate Mode
- When Stylus Palm Rejection is ON, small fingertip touches (`< 28px`) can now 1-finger scroll the note smoothly while larger resting palms are ignored and 2-finger pan remains available.

> **Update Note**: Install `Notes-by-Bai.apk` directly over your current version (do not uninstall).

---

## What's New in Notes by Bai v4.0.1

### Fixes & Hardening (v4.0.1)
- **Vault Move & Backup Crypto Integrity**: Moving notes into or out of Hidden Vault folders now automatically encrypts/decrypts at rest, `exportBackup` / `importBackup` preserves wrapped vault keys (`vaultPin`) and folder lock flags so encrypted notes stay recoverable with your PIN after a restore, and `duplicateNote` returns decrypted text when unlocked.
- **Knowledge Graph Vault Isolation**: Locked and system vault folders (`Passwords & Keys`) are now strictly excluded from the `[[Wiki-Link]]` Knowledge Graph even while the vault is unlocked.
- **Two-Sided LAN Sync Conflict Detection & Push-Back**: `POST /api/lan-sync` now preserves two-sided edits when `detectConflicts` is active so newer offline edits never silently overwrite the other device, and resolving conflicts automatically pushes the merged result back to the PC server.
- **Annotate Mode Two-Finger Touch Scrolling**: Restored two-finger vertical scrolling in `StrokeLayer` on phones and tablets when using Pointer Events (including with Stylus Palm Rejection enabled).
- **Web Clipper SSRF Host Check**: Fixed hostname filtering to properly block bracketed IPv6 private/ULA/link-local addresses without falsely blocking public domains starting with `fc` or `fd` (like `fda.gov` or `fdroid.org`).

### v4.0.0 Highlights
- **AES-256-GCM Hidden Vault Encryption**: Zero-knowledge at-rest encryption for vault note bodies with PIN-wrapped DEK.
- **Terminal QR Wi-Fi Pairing & Sync Conflict Resolver**: 1-tap `BAILAN1:` QR code pairing from `server.js` plus side-by-side line-diff conflict resolution.
- **Weak Spots Mistake Deck & 1-Page Cram Sheet PDF**: Automatic SM-2 drill deck from missed exam questions and offline 2-column printable cram sheets.
- **Wiki-Link Knowledge Graph, Web Clipper, Whiteboard KaTeX OCR, Stylus Palm Rejection, Lecture Timestamps & Tablet Split Layout**.

> **Update Note**: Install `Notes-by-Bai.apk` directly over your current version (do not uninstall).

---

## What's New in Notes by Bai v2.7.1

### 1. High-Res Small-Text School Calendar & GEC Photo Reader
- **Auto High-Res Tiling & Ink Contrast Boost**: Tall or wide Academic Calendar and GEC Schedule photos are now automatically sliced into overlapping high-res strips with adaptive contrast enhancement before Vision OCR so tiny dates and exam ranges aren't downsampled into blur.
- **2-Stage OCR + Truncated-JSON Recovery**: Long multi-semester photos use per-strip verbatim OCR transcription paired with offline/AI date structuring and truncated-JSON recovery so partial long responses never fail cleanly.
- **Multi-Photo & Scanned PDF Upload**: Select multiple zoomed screenshots at once (`Upload Photo(s)` / `Upload Image(s)`), plus automatic Canvas page rendering for image-only scanned PDFs.

### 2. Announcements Mobile Polish & Link Import Messaging
- Wrapped long URLs cleanly inside `.ann-card-body` with zero horizontal card overflow, made course filter chips crisp single-line horizontally scrollable pills, prevented header title truncation at `390px`, and added direct Web `fetch()` + clearer CORS messaging for external public PDF links.

> **Update Note**: Install `Notes-by-Bai.apk` directly over your current version (do not uninstall).

---

## What's New in Notes by Bai v2.7.0

### 1. Tactile Study Desk UI/UX Redesign (100% Feature Parity)
- **Bundled Editorial Typography**: Offline **Newsreader** display headings, **Plus Jakarta Sans** UI typography, and **JetBrains Mono** tabular metadata/dates across Notes Home, Reader, Courses, Planner, and Tools.
- **Calibrated Campus Paper & Midnight Desk Themes**: Refined ink contrast, unified **Campus Today** card (Announcements + Today's Schedule + GEC badges), clean Note Reader **Floating Study Dock** + Margin-Ink indicator bars, hairline notes list, and organized **Study Labs** + **Session Capture** tools hub—with Studio, Frosted Glass, and Aurora Glass parity across all 12 themes.

### 2. Hybrid Canvas Professor Files Detection & Smart 1-Tap Import
- **In-App Canvas Session (Works Without Personal Access Tokens)**: On Android, sign in directly on your school's official Canvas page inside Notes by Bai (`BaiNativeCanvas`) without ever storing your password—then automatically detect newly uploaded PDFs, PowerPoint decks, Word docs, and module links across enrolled courses even when professors hide the Files tab (`403` fallback).
- **Selective 1-Tap Import & Notifications**: Shows new professor files across **Home**, **Courses Dashboard**, and each course's **Modules** tab (`New from Canvas` tray) with optional Android notifications and 1-tap RAG indexing for **Course AI Tutor**.
- **Smart Share & Announcement File Links**: Sharing a file from Canvas/Downloads automatically matches the right subject & suggests its module name (`Module 4`, `Week 5`), and Announcements extract Google Docs/Slides/Drive & direct PDF/PPTX/DOCX links for 1-tap module import.

### 3. School Calendar & GEC Photo Upload Bug Fix
- Fixed `HTTP 400: missing field 'content'` errors when uploading Academic Calendar or GEC F2F/Virtual Schedule photos/PDFs, along with Lecture Recorder and Schedule PDF AI extraction calls.

> **Update Note**: Install `Notes-by-Bai.apk` directly over your current version (do not uninstall).

---

## What's New in Notes by Bai v2.6.0

### 1. Automatic Multi-Term School Calendar Maker & Mid-Semester Revision Updater
- **Full Academic Year Extraction**: Upload your school’s official academic calendar photo, PDF, or text to extract all 3 terms (**1st Sem**, **2nd Sem**, **Summer**), infer cross-year dates (Jul–Dec vs Jan–Jun) and cross-month ranges, and auto-separate Undergrad/Non-Grad exams from Grad-only dates.
- **Safe Mid-Sem Revision Diff**: When the school revises dates mid-semester, upload the updated calendar or paste a quick memo — inspect **`Moved`**, **`Added`**, and **`Removed`** changes with checkboxes before syncing without ever wiping personal tasks or Canvas items.

### 2. GEC Set A / Set B F2F vs. Virtual Auto-Matcher
- **Smart Enrolled-Course Matching**: Upload your GEC F2F/Virtual weekly matrix (plus optional Master GEC Room Schedule), automatically match only your enrolled GEC subjects via aliases (with 1-tap **Set A | Set B | Not GEC** pills), and resolve split-week shifts (`Dec 1–2` vs `Dec 3–4`) & merged special periods (`Adjustment Period`, `Midterm Exam`, `University Days`, `Holy Days`, `Final Exam`).
- **Live Modality Badges**: Shows green **`F2F · Room`**, indigo **`VIRTUAL`**, and amber **Period** badges across Notes Home, Timetable (**This Week / Next Week**), and School Calendar.

### 3. Instant Schedule Spotlight & Unified Planner vs. Courses UX
- **Today's Schedule Spotlight on Notes Home**: Paired right beneath **Announcements Spotlight** with today's classes, live GEC F2F/Virtual tags, and 1-tap jumps to **Timetable** and **School Cal**.
- **Clean Planner vs. Courses Split**: Unified **Planner** around *WHEN* (**Timetable**, **School Cal**, **Tasks & Canvas**) while keeping **Courses** focused on *WHAT* (Subjects, Modules, AI Syllabus Studio, Course Grades/GWA, Daily Review).

### 4. Distinct PDF Export Designs, Visual Previews & Formatted Print
- **5 Distinct Layouts**: Redesigned **Academic** (navy university handout), **Cheat Sheet** (true 2-column dense card grid), **Code & Tech** (dark slate banner & dark `#111827` code blocks), **Editorial** (warm `#FCFBF7` ivory cream paper + locked Times serif), and **Minimal** (pure B&W Swiss ink-saver).
- **Mini Visual Preview Cards & Print Parity**: Preview each layout visually right inside the Export sheet, and **`Print / system PDF`** now renders formatted Markdown matching the selected PDF theme.

> **Update Note**: Install `Notes-by-Bai.apk` directly over your current version (do not uninstall).

---

## What's New in Notes by Bai v2.5.0

### 1. Smart Task-Based AI Router (`BAI-Route`) & Deep Think Auto-Switch
- **Task-Aware Free Routing**: Automatically routes requests by task (`fast`, `balanced`, `code`, `reasoning`, `syllabus`, `vision`) across free-tier models (both within 1 provider key and across multiple saved keys) using live latency, RPM load spreading, and cooldown health.
- **Balanced Deep Think Fallback**: Adds stall detection (~12–14s, widened on Slow Internet Mode) to both streaming and non-streaming Deep Think calls, seamlessly switching to backup reasoning models or fast reasoning-boosted models when slow or unavailable.
- **Smart Task Routing Toggle**: Enabled by default in **Settings → AI Backend** (turn off anytime to pin manually).

### 2. Free-Only LLM Presets
- Removed paid-only presets (**OpenAI**, **DeepSeek**) and auto-migrates legacy selections cleanly to saved free-tier providers (**Groq**, **Google Gemini**, **OpenRouter**, **Cerebras**, **Mistral**, **NVIDIA**, **Kilo**, **SambaNova**, **GitHub Models**, **HuggingFace**, or **Custom**).

### 3. Full-Block Code Wrapping & Selection Support
- Upgraded unfenced code detection with a **Smart Full-Block Boundary Engine** that tracks `{}`, `()`, `[]` delimiter balance, bridges blank lines/comments, and reads & wraps entire multi-function programs — plus respects explicit highlighted text selections.

### 4. Redesigned 4-Tab Editorial-Glass UI & Top Announcements Spotlight
- **4-Tab Navigation**: Clean frosted bottom bar on mobile and left rail on tablets/desktops (**Notes**, **Courses**, **Planner**, **Tools**).
- **Announcements Front & Center**: Elevated **Announcements Spotlight** card right at the top of Notes Home (with unread count, 1-tap Mark Read, Sync, and View All), followed by **Recent & Pinned** cards, Quick Capture, and a **2-Column Subject Folder Grid**.

### 5. AI Syllabus Studio & Hands-On Practical Labs
- **Full-Semester Syllabus Analyzer**: Upload PDF, DOCX, PPTX, photo OCR, or pasted text to extract weekly modules, objectives, grading weights, and exam dates (with 1-tap sync to Courses, Grades & Calendar).
- **Accuracy-Verified Sources + Hybrid 3-Tier Practical Labs**: Filters homonyms across Wikipedia, Wikibooks, OpenAlex, MDN, and optional Tavily, pairs theory with hands-on labs (native Code/Grapher/Logic/NetLab/Algo labs, live Formula Calculators & Case Simulators, and on-demand sandboxed custom HTML/JS simulators), and verifies understanding with an **Applied Mastery Gate**.

> **Update Note**: Install `Notes-by-Bai.apk` directly over your current version (do not uninstall).

---

## What's New in Notes by Bai v2.4.0

### 1. Code Block Wrapping & Smart Output Fixes
- **Preserved Newlines & Quotes in Code Blocks**: Fixed Clean Edit Mode `<pre>` serialization (`extractPreCodeText`) and Enter/Paste handling so wrapping C/C++/Python/JS code never squishes lines together or breaks quotes (`'`, `"`).
- **Clean Scrollable Smart Output Drawer**: Fixed Step-by-Step AI math/code output cards overflowing over the bottom Smart Bar, plus wrapped long API error callouts cleanly on narrow screens.

### 2. Free-Only Live Models, 1-Tap Reasoning Picker & New Providers
- **DeepSeek, SambaNova, GitHub Models & HuggingFace**: Added official OpenAI-compatible presets alongside Groq, Gemini, OpenRouter, Cerebras, Mistral, NVIDIA, and Kilo.
- **Free vs All Filter + Pricing/Thinking Badges**: Live `/models` refresh automatically sorts free models first, shows `FREE`/`PAID`/`THINK` tags, and lets you filter to **Free Only** so you never accidentally hit HTTP 402 paid-model errors (with clear HTTP 402 guidance + backup failover).
- **1-Tap Primary & Reasoning Model Picker**: Switch between **Primary** and **Reasoning** right above the model chips and tap any model to assign it — no more manually typing reasoning model IDs.

### 3. Fast Line Explain & Highlight Partial Selection
- **Compact Context Explain (~1–2s)**: Tapping any line in Read Mode now uses a lightweight nearby context window instead of rescanning the whole note.
- **Explain Selection**: Highlight any specific phrase or partial line in Read Mode and tap **Explain Selection** to explain only the selected part.

### 4. Reliable Classroom Lecture Recording & Live Dictation
- **Native Android Audio Recorder (`BaiNativeRecorder`)**: Fixes Android WebView "Permission denied" errors in Groq Whisper mode even when mic permission is already granted, with automatic rolling **25s** chunk transcription for long teacher discussions.
- **Continuous Live Speech Recognition**: Reuses Android's `SpeechRecognizer` with fast 60ms restart, generous 4s silence timeouts, resilient transient-error retries, and automatic trailing-word flush on pause/stop so no spoken words are dropped midway.

### 5. Cleaner Copy Throughout
- Trimmed redundant filler text across Settings, Home, Smart Detect, and Lecture Recorder.

> **Update Note**: Install `Notes-by-Bai.apk` directly over your current version (do not uninstall).
