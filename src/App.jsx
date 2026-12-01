/**
 * Root App — navigation, Android hardware Back button & browser history sync,
 * safe empty-note cleanup (preserving photo/drawing notes), and responsive
 * 2-pane split layout on tablets/desktops (>= 900px).
 */
import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { FileText, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import FoldersScreen from './components/FoldersScreen';
import AppNavShell from './components/AppNavShell';
import { db, getNote, ensureSeeded, purgeOldTrash, noteHasContent, getHomeSummary } from './store/db';
import { lockVault, subscribeVault } from './lib/vault';
import { subscribeAiJobs, subscribeAiJobDone } from './lib/aiTaskRunner';
import { checkForAppUpdateAuto, dismissUpdateVersion, isUpdateDismissed } from './lib/appUpdater';
import { useDialog } from './components/ui/DialogProvider';

const HOME_CACHE_KEY = 'aicn:homeCache:v1';
const LAST_TRASH_PURGE_KEY = 'aicn:lastTrashPurge';
const TRASH_PURGE_INTERVAL_MS = 12 * 3600 * 1000;

function hasCanvasConfigured() {
  try {
    return Boolean(
      (localStorage.getItem('aicn:canvasIcsUrl') || '').trim() ||
        (localStorage.getItem('aicn:canvasRssUrls') || '').trim() ||
        (localStorage.getItem('aicn:canvasToken') || '').trim()
    );
  } catch {
    return false;
  }
}

async function runBackgroundCanvasSyncIfConfigured() {
  if (!hasCanvasConfigured()) return null;
  const { autoSyncCanvasIfStale } = await import('./lib/canvasSync');
  return autoSyncCanvasIfStale();
}

const NotesListScreen = lazy(() => import('./components/NotesListScreen'));
const NoteEditor = lazy(() => import('./components/NoteEditor'));
const StudyScreen = lazy(() => import('./components/StudyScreen'));
const ReviewDashboardScreen = lazy(() => import('./components/ReviewDashboardScreen'));
const ExamSummaryScreen = lazy(() => import('./components/ExamSummaryScreen'));
const ExamPaperScreen = lazy(() => import('./components/ExamPaperScreen'));
const TrashScreen = lazy(() => import('./components/TrashScreen'));
const SettingsScreen = lazy(() => import('./components/SettingsScreen'));
const ImportSheet = lazy(() => import('./components/ImportSheet'));
const DevToolkitScreen = lazy(() => import('./components/DevToolkitScreen'));
const LearnCodingScreen = lazy(() => import('./components/LearnCodingScreen'));
const LearnSubjectsScreen = lazy(() => import('./components/LearnSubjectsScreen'));
const StudentHubScreen = lazy(() => import('./components/StudentHubScreen'));
const CoursesDashboardScreen = lazy(() => import('./components/CoursesDashboardScreen'));
const AnnouncementsScreen = lazy(() => import('./components/AnnouncementsScreen'));
const ThemeStudioScreen = lazy(() => import('./components/ThemeStudioScreen'));
const OnboardingGuideModal = lazy(() => import('./components/OnboardingGuideModal'));
const ToolsHubScreen = lazy(() => import('./components/ToolsHubScreen'));
const KnowledgeGraphScreen = lazy(() => import('./components/KnowledgeGraphScreen'));
const SyllabusStudioScreen = lazy(() => import('./components/SyllabusStudioScreen'));
const CampusMemoSheet = lazy(() => import('./components/course/CampusMemoSheet'));

function ScreenLoading({ label = 'Loading…' }) {
  return (
    <div className="screen" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div className="scan-indicator">
        <span className="spinner" /> {label}
      </div>
    </div>
  );
}

export default function App() {
  const [ready, setReady] = useState(() => {
    try {
      return Boolean(localStorage.getItem(HOME_CACHE_KEY));
    } catch {
      return false;
    }
  });
  const [screen, setScreen] = useState('folders'); // folders | list | editor | study | exam | trash | settings
  const [folder, setFolder] = useState(null);
  const [note, setNote] = useState(null);
  const [noteInitialMode, setNoteInitialMode] = useState(null);
  const [examPaperTarget, setExamPaperTarget] = useState(null); // { sourceNote?, sourceFolder?, sourceCourse?, returnScreen }
  const [themesReturnTo, setThemesReturnTo] = useState('folders');
  const [syllabusReturnTo, setSyllabusReturnTo] = useState('folders');
  const [coursesInitialSection, setCoursesInitialSection] = useState('courses');
  const [coursesOpenCanvasFiles, setCoursesOpenCanvasFiles] = useState(false);
  const [plannerInitialTab, setPlannerInitialTab] = useState('timetable');
  const [sharedImport, setSharedImport] = useState(null); // { file?, text?, title? } from Android Share Target
  const [campusMemoShare, setCampusMemoShare] = useState(null); // { file?, text? } for 1-tap FB memo scan
  const [onboardingModal, setOnboardingModal] = useState(null); // null | 'wizard' | 'guide'
  const { toast } = useDialog();
  const [sidebarTick, setSidebarTick] = useState(0);
  const [bgAiJobs, setBgAiJobs] = useState([]);
  const [availableUpdate, setAvailableUpdate] = useState(null);
  const [navBadges, setNavBadges] = useState({ unreadAnn: 0, dueCards: 0 });
  const noteIdRef = useRef(null);
  noteIdRef.current = note?.id || null;

  useEffect(() => {
    const unsubJobs = subscribeAiJobs(list => setBgAiJobs(list || []));
    const unsubDone = subscribeAiJobDone(job => {
      bumpSidebar();
      if (job?.meta?.noteId && job.meta.noteId === noteIdRef.current) {
        db.notes
          .get(job.meta.noteId)
          .then(fresh => {
            if (fresh) setNote(prev => (prev && prev.id === fresh.id ? { ...prev, ...fresh } : prev));
          })
          .catch(() => {});
      }
      if (job?.label) {
        toast(`${job.label} is ready!`, { type: 'success' });
      }
    });
    return () => {
      unsubJobs();
      unsubDone();
    };
  }, [toast]);

  // Silent startup release check (cached 6h) so friends see update banner automatically
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    const t = setTimeout(() => {
      checkForAppUpdateAuto()
        .then(res => {
          if (live && res?.hasUpdate && !isUpdateDismissed(res.latestVersion)) {
            setAvailableUpdate(res);
          }
        })
        .catch(() => {});

      import('./lib/campusAlerts')
        .then(async ca => {
          const res = await ca.syncCampusAlertsFeed();
          if (!live || !res?.newAlerts?.length) return;
          const courses = await db.courses.toArray().catch(() => []);
          const myDept = ca.getStudentDepartment();
          const relevantNew = res.newAlerts.filter(a => ca.alertAppliesToStudent(a, myDept, courses));
          if (relevantNew.length > 0) {
            const notifMod = await import('./lib/notifications').catch(() => null);
            await notifMod?.notifyNewCampusAlert?.(relevantNew[0]);
            await notifMod?.syncDeadlineNotifications?.();
            bumpSidebar();
          }
        })
        .catch(() => {});
    }, 2400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ready]);
  const [isWide, setIsWide] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('aicn:tabletSidebarCollapsed') === 'true';
    } catch {
      return false;
    }
  });
  const toggleTabletSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('aicn:tabletSidebarCollapsed', next ? 'true' : 'false');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Back-button interceptor ref (e.g., open modals, chat sheet, slide-up panel)
  const overlayBackRef = useRef(null);
  const registerOverlayBack = useCallback(fn => {
    overlayBackRef.current = fn;
  }, []);

  const bumpSidebar = useCallback(() => setSidebarTick(t => t + 1), []);

  // Keep Planner & Courses nav badges fresh without blocking startup
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    Promise.all([
      db.plannerItems.where('type').equals('announcement').toArray().catch(() => []),
      getHomeSummary().catch(() => ({ dueCardsCount: 0 })),
      import('./lib/notifications').catch(() => null),
    ]).then(([anns, sum, notifMod]) => {
      if (!live) return;
      const isReadFn = notifMod?.isAnnouncementRead;
      const unreadAnn = isReadFn ? anns.filter(a => !isReadFn(a)).length : anns.length;
      setNavBadges({ unreadAnn, dueCards: sum?.dueCardsCount || 0 });
    });
    return () => {
      live = false;
    };
  }, [ready, sidebarTick]);

  const handleNoteChanged = useCallback(
    (updatedPatch, opts = {}) => {
      if (opts?.metadataChanged !== false) bumpSidebar();
      if (updatedPatch && typeof updatedPatch === 'object') {
        setNote(prev => (prev ? { ...prev, ...updatedPatch } : prev));
      }
    },
    [bumpSidebar]
  );

  // Track wide viewport for tablet/desktop 2-pane split view
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = e => setIsWide(e.matches);
    setIsWide(mq.matches);
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else if (mq.removeListener) mq.removeListener(onChange);
    };
  }, []);

  // Fast cold start: seed folders if needed, defer trash purge, notifications & Canvas sync past startup window
  useEffect(() => {
    let alive = true;
    ensureSeeded()
      .then(mutated => {
        if (!alive) return;
        setReady(true);
        if (mutated) bumpSidebar();
      })
      .catch(() => {
        if (alive) setReady(true);
      });

    const tNotif = setTimeout(() => {
      if (!alive || !Capacitor.isNativePlatform?.()) return;
      import('./lib/notifications')
        .then(m => m.syncDeadlineNotifications?.())
        .catch(() => {});
    }, 1800);

    const tPurge = setTimeout(() => {
      if (!alive) return;
      try {
        const last = Number(localStorage.getItem(LAST_TRASH_PURGE_KEY) || 0) || 0;
        if (Date.now() - last < TRASH_PURGE_INTERVAL_MS) return;
        localStorage.setItem(LAST_TRASH_PURGE_KEY, String(Date.now()));
      } catch {
        // ignore storage errors
      }
      purgeOldTrash().catch(() => {});
    }, 2500);

    const tCanvas = setTimeout(() => {
      if (!alive) return;
      runBackgroundCanvasSyncIfConfigured()
        .then(res => {
          if (alive && res?.ran && (res.added > 0 || res.updated > 0)) bumpSidebar();
        })
        .catch(() => {});
    }, 3000);

    const tCanvasFiles = setTimeout(() => {
      if (!alive) return;
      const hasNative = typeof window !== 'undefined' && window.BaiNativeCanvas?.isAvailable?.();
      let hasToken = false;
      try {
        hasToken = Boolean((localStorage.getItem('aicn:canvasToken') || '').trim());
      } catch {
        hasToken = false;
      }
      if (!hasNative && !hasToken) return;
      import('./lib/canvasFiles')
        .then(m => m.autoCheckCanvasFilesIfStale?.())
        .then(res => {
          if (alive && res?.ran && res.newlyDetected?.length > 0) bumpSidebar();
        })
        .catch(() => {});
    }, 4200);

    return () => {
      alive = false;
      clearTimeout(tNotif);
      clearTimeout(tPurge);
      clearTimeout(tCanvas);
      clearTimeout(tCanvasFiles);
    };
  }, [bumpSidebar]);

  // First-run Onboarding check deferred cleanly past first paint (0 KB eager cost for returning users)
  useEffect(() => {
    if (!ready) return undefined;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const { ONBOARDING_DONE_KEY, shouldAutoShowOnboarding } = await import('./lib/onboarding');
        const onboardingDone = localStorage.getItem(ONBOARDING_DONE_KEY) === 'true';
        if (onboardingDone) return;
        const { getDirectConfig } = await import('./lib/aiConfig');
        const hasApiKey = Boolean(getDirectConfig().key?.trim());
        if (hasApiKey) return;
        const [noteCount, courseCount] = await Promise.all([
          db.notes.count().catch(() => 0),
          db.courses.count().catch(() => 0),
        ]);
        if (alive && shouldAutoShowOnboarding({ onboardingDone, noteCount, courseCount, hasApiKey })) {
          setOnboardingModal('wizard');
        }
      } catch {
        // never fail startup on onboarding check
      }
    }, 450);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [ready]);

  // Idle-prefetch list & editor chunks well after first interactive paint
  useEffect(() => {
    if (!ready || typeof window === 'undefined') return undefined;
    let idleId = null;
    const warm = () => {
      import('./components/NotesListScreen').catch(() => {});
      import('./components/NoteEditor').catch(() => {});
    };
    const t = setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(warm, { timeout: 4000 });
      } else {
        warm();
      }
    }, 2600);
    return () => {
      clearTimeout(t);
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [ready]);

  // Android "Share to Notes by Bai" Intent Receiver (PDF, PPTX, DOCX, image, .bai.json, or BAIDROP/Canvas text)
  useEffect(() => {
    const tryImportBaiDrop = async rawStr => {
      const s = String(rawStr || '').trim();
      if (!s) return false;
      const isCode =
        s.startsWith('BAIDROP1:') ||
        /^BAIGIST:/i.test(s) ||
        /^https?:\/\/gist\.github\.com\//i.test(s);
      const isBaiJson = s.startsWith('{') && s.includes('"notes-by-bai"');
      if (!isCode && !isBaiJson) return false;
      try {
        let payloadText = s;
        if (/^(?:BAIGIST:|https?:\/\/gist\.github\.com\/)/i.test(s)) {
          const { fetchBaiDropGist } = await import('./lib/githubSync');
          payloadText = await fetchBaiDropGist(s);
        }
        const { importNoteBaiBundle } = await import('./lib/baiDrop');
        const res = await importNoteBaiBundle(payloadText);
        bumpSidebar();
        if (res?.note) {
          setFolder(res.folder || { id: '__all__', name: 'All Notes' });
          setNote(res.note);
          setScreen('editor');
        }
        return true;
      } catch {
        return false;
      }
    };

    const consumeSharePayload = async detail => {
      if (!detail || typeof detail !== 'object') return;
      try {
        if (detail.base64 && detail.fileName) {
          const bin = atob(detail.base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          if (/\.bai\.json$/i.test(detail.fileName) || detail.mimeType === 'application/json') {
            const textStr = new TextDecoder().decode(bytes);
            if (await tryImportBaiDrop(textStr)) {
              if (typeof window !== 'undefined') window.__BAI_SHARED_PAYLOAD__ = null;
              return;
            }
          }
          const file = new File([bytes], detail.fileName, {
            type: detail.mimeType || 'application/octet-stream',
          });
          setSharedImport({ file, title: detail.title || '' });
        } else if (detail.text) {
          if (await tryImportBaiDrop(detail.text)) {
            if (typeof window !== 'undefined') window.__BAI_SHARED_PAYLOAD__ = null;
            return;
          }
          setSharedImport({ text: detail.text, title: detail.title || 'Shared from Canvas' });
        }
      } catch {
        // ignore malformed payload
      }
      if (typeof window !== 'undefined') window.__BAI_SHARED_PAYLOAD__ = null;
    };

    if (typeof window !== 'undefined' && window.__BAI_SHARED_PAYLOAD__) {
      consumeSharePayload(window.__BAI_SHARED_PAYLOAD__);
    }
    const onShare = e => consumeSharePayload(e?.detail);
    window.addEventListener('bai-share', onShare);
    return () => window.removeEventListener('bai-share', onShare);
  }, []);

  const pushHistoryEntry = useCallback(nextScreen => {
    try {
      if (typeof window !== 'undefined' && window.history?.pushState) {
        window.history.pushState({ screen: nextScreen }, '');
      }
    } catch {
      // ignore sandboxed history errors
    }
  }, []);

  const handleOpenFolder = useCallback(
    f => {
      setFolder(f);
      setScreen('list');
      pushHistoryEntry('list');
    },
    [pushHistoryEntry]
  );

  const handleOpenNote = useCallback(
    async (targetNote, folderArg = null, opts = null) => {
      if (folderArg) {
        setFolder(folderArg);
      } else if (!folder && targetNote?.folderId) {
        const f = await db.folders.get(targetNote.folderId);
        setFolder(f || { id: '__all__', name: 'All Notes' });
      }
      setNoteInitialMode(opts?.startInEdit ? 'edit' : null);
      setNote(targetNote);
      setScreen('editor');
      pushHistoryEntry('editor');
    },
    [folder, pushHistoryEntry]
  );

  const cleanupEmptyNoteIfNeeded = useCallback(async currentNote => {
    if (!currentNote?.id) return;
    const fresh = await getNote(currentNote.id);
    // Only remove genuinely empty abandoned notes (never delete notes with photos or drawings!)
    if (fresh && !noteHasContent(fresh)) {
      await db.notes.delete(currentNote.id);
      bumpSidebar();
    }
  }, [bumpSidebar]);

  const handleBackToFolders = useCallback(() => {
    setScreen('folders');
    setFolder(null);
    setNote(null);
    bumpSidebar();
  }, [bumpSidebar]);

  const handleBackFromEditor = useCallback(async () => {
    await cleanupEmptyNoteIfNeeded(note);
    bumpSidebar();
    if (folder) {
      setScreen('list');
      setNote(null);
    } else {
      setScreen('folders');
      setNote(null);
    }
  }, [note, folder, cleanupEmptyNoteIfNeeded, bumpSidebar]);

  const handleBackFromStudy = useCallback(async () => {
    if (note) {
      const fresh = await getNote(note.id);
      if (fresh) {
        setNote(fresh);
        setScreen('editor');
        return;
      }
    }
    setScreen(folder ? 'list' : 'folders');
    setNote(null);
  }, [note, folder]);

  const handleOpenExam = useCallback(
    f => {
      setFolder(f);
      setScreen('exam');
      pushHistoryEntry('exam');
    },
    [pushHistoryEntry]
  );

  const handleOpenTrash = useCallback(() => {
    setScreen('trash');
    pushHistoryEntry('trash');
  }, [pushHistoryEntry]);

  const handleOpenSettings = useCallback(() => {
    setScreen('settings');
    pushHistoryEntry('settings');
  }, [pushHistoryEntry]);

  const handleOpenThemes = useCallback(
    (returnTo = 'folders') => {
      setThemesReturnTo(returnTo);
      setScreen('themes');
      pushHistoryEntry('themes');
    },
    [pushHistoryEntry]
  );

  const handleOpenReview = useCallback(() => {
    setScreen('review');
    pushHistoryEntry('review');
  }, [pushHistoryEntry]);

  const handleOpenToolkit = useCallback(() => {
    setScreen('toolkit');
    pushHistoryEntry('toolkit');
  }, [pushHistoryEntry]);

  const handleOpenCoding = useCallback(() => {
    setScreen('coding');
    pushHistoryEntry('coding');
  }, [pushHistoryEntry]);

  const handleOpenSubjects = useCallback(() => {
    setScreen('subjects');
    pushHistoryEntry('subjects');
  }, [pushHistoryEntry]);

  const handleOpenPlanner = useCallback(
    tab => {
      if (typeof tab === 'string' && ['timetable', 'calendar', 'tasks'].includes(tab)) {
        setPlannerInitialTab(tab);
      }
      setScreen('planner');
      pushHistoryEntry('planner');
    },
    [pushHistoryEntry]
  );

  const handleOpenCourses = useCallback(
    (opts = {}) => {
      if (opts?.section === 'schedule') {
        handleOpenPlanner('timetable');
        return;
      }
      setCoursesOpenCanvasFiles(Boolean(opts?.openCanvasFiles));
      setCoursesInitialSection('courses');
      setScreen('courses');
      pushHistoryEntry('courses');
    },
    [handleOpenPlanner, pushHistoryEntry]
  );

  const handleOpenAnnouncements = useCallback(() => {
    setScreen('announcements');
    pushHistoryEntry('announcements');
  }, [pushHistoryEntry]);

  const handleOpenTools = useCallback(() => {
    setScreen('tools');
    pushHistoryEntry('tools');
  }, [pushHistoryEntry]);

  const handleOpenSyllabus = useCallback(
    (returnTo = 'folders') => {
      setSyllabusReturnTo(typeof returnTo === 'string' ? returnTo : 'folders');
      setScreen('syllabus');
      pushHistoryEntry('syllabus');
    },
    [pushHistoryEntry]
  );

  const handleOpenExamPaper = useCallback(
    ({ sourceNote = null, sourceFolder = null, sourceCourse = null }) => {
      setExamPaperTarget({
        sourceNote,
        sourceFolder,
        sourceCourse,
        returnScreen: screen,
      });
      setScreen('exam-paper');
      pushHistoryEntry('exam-paper');
    },
    [screen, pushHistoryEntry]
  );

  const handleBackFromExamPaper = useCallback(() => {
    const prev = examPaperTarget?.returnScreen;
    setExamPaperTarget(null);
    if (prev === 'study' && note) setScreen('study');
    else if (prev === 'editor' && note) setScreen('editor');
    else if (prev === 'exam' && folder) setScreen('exam');
    else if (prev === 'courses') setScreen('courses');
    else handleBackToFolders();
  }, [examPaperTarget, note, folder, handleBackToFolders]);

  const handleNoteMoved = useCallback(
    newFolder => {
      if (newFolder) setFolder(newFolder);
      setNote(prev => (prev ? { ...prev, folderId: newFolder.id } : prev));
      bumpSidebar();
    },
    [bumpSidebar]
  );

  const handleNoteDeleted = useCallback(() => {
    setNote(null);
    setScreen(folder ? 'list' : 'folders');
    bumpSidebar();
  }, [folder, bumpSidebar]);

  // Unified logical "Go Back" handler for Android hardware back button & browser popstate
  const handleLogicalBack = useCallback(async () => {
    // 1. Let active overlay (ChatSheet, SlideUpPanel, DrawMode, ImageViewer) consume back first
    if (overlayBackRef.current && overlayBackRef.current() === true) {
      return true;
    }
    if (onboardingModal) {
      setOnboardingModal(null);
      return true;
    }
    if (sharedImport) {
      setSharedImport(null);
      return true;
    }
    if (screen === 'exam-paper') {
      handleBackFromExamPaper();
      return true;
    }
    if (screen === 'study') {
      await handleBackFromStudy();
      return true;
    }
    if (screen === 'editor') {
      await handleBackFromEditor();
      return true;
    }
    if (screen === 'themes') {
      if (themesReturnTo === 'settings') {
        setScreen('settings');
      } else {
        handleBackToFolders();
      }
      return true;
    }
    if (
      screen === 'list' ||
      screen === 'exam' ||
      screen === 'review' ||
      screen === 'toolkit' ||
      screen === 'coding' ||
      screen === 'subjects' ||
      screen === 'tools' ||
      screen === 'syllabus' ||
      screen === 'planner' ||
      screen === 'courses' ||
      screen === 'announcements' ||
      screen === 'trash' ||
      screen === 'settings'
    ) {
      handleBackToFolders();
      return true;
    }
    return false;
  }, [
    screen,
    onboardingModal,
    sharedImport,
    themesReturnTo,
    handleBackFromExamPaper,
    handleBackFromStudy,
    handleBackFromEditor,
    handleBackToFolders,
  ]);

  const logicalBackRef = useRef(handleLogicalBack);
  useEffect(() => {
    logicalBackRef.current = handleLogicalBack;
  }, [handleLogicalBack]);

  // Auto-lock private vault when switching apps / backgrounding tab, and auto-sync Canvas on foreground resume
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        lockVault();
      } else if (document.visibilityState === 'visible') {
        runBackgroundCanvasSyncIfConfigured()
          .then(res => {
            if (res?.ran && (res.added > 0 || res.updated > 0)) bumpSidebar();
          })
          .catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    let capStateListener = null;
    if (Capacitor.isNativePlatform?.()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          lockVault();
        } else {
          runBackgroundCanvasSyncIfConfigured()
            .then(res => {
              if (res?.ran && (res.added > 0 || res.updated > 0)) bumpSidebar();
            })
            .catch(() => {});
        }
      })
        .then(h => {
          capStateListener = h;
        })
        .catch(() => {});
    }
    const unsub = subscribeVault(unlocked => {
      if (!unlocked) {
        setFolder(cur => {
          if (cur?.locked) {
            setNote(null);
            setScreen('folders');
            return null;
          }
          return cur;
        });
        bumpSidebar();
      }
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      capStateListener?.remove?.();
      unsub();
    };
  }, [bumpSidebar]);

  // Android Capacitor hardware back button
  useEffect(() => {
    if (!Capacitor.isNativePlatform?.()) return;
    let listener = null;
    CapApp.addListener('backButton', async () => {
      const handled = await logicalBackRef.current();
      if (!handled) {
        CapApp.exitApp();
      }
    })
      .then(handle => {
        listener = handle;
      })
      .catch(() => {});
    return () => {
      listener?.remove?.();
    };
  }, []);

  // Web browser Back button integration
  useEffect(() => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform?.()) return;
    const onPopState = () => {
      logicalBackRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  if (!ready) {
    return (
      <div className="app-root" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="scan-indicator">
          <span className="spinner" /> Loading your notes…
        </div>
      </div>
    );
  }

  // Render active main workspace panel
  const renderMainPanel = () => {
    if (screen === 'editor' && note) {
      return (
        <Suspense fallback={<ScreenLoading label="Opening Note…" />}>
          <NoteEditor
            key={note.id}
            note={note}
            initialMode={noteInitialMode}
            folderName={folder?.name || ''}
            folderMode={folder?.mode || 'study'}
            onOpenNote={handleOpenNote}
            onNoteMoved={handleNoteMoved}
            onNoteDeleted={handleNoteDeleted}
            onNoteChanged={handleNoteChanged}
            onRegisterBack={registerOverlayBack}
            onOpenExamPaper={srcNote => handleOpenExamPaper({ sourceNote: srcNote })}
            onOpenStudy={async () => {
              const fresh = await getNote(note.id);
              if (fresh) {
                setNote(fresh);
                setScreen('study');
                pushHistoryEntry('study');
              }
            }}
            onBackToList={handleBackFromEditor}
          />
        </Suspense>
      );
    }
    if (screen === 'study' && note) {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Study Mode…" />}>
          <StudyScreen
            note={note}
            onBack={handleBackFromStudy}
            onOpenExamPaper={handleOpenExamPaper}
          />
        </Suspense>
      );
    }
    if (screen === 'exam-paper' && examPaperTarget) {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Exam Builder…" />}>
          <ExamPaperScreen
            sourceNote={examPaperTarget.sourceNote}
            sourceFolder={examPaperTarget.sourceFolder}
            sourceCourse={examPaperTarget.sourceCourse}
            onBack={handleBackFromExamPaper}
          />
        </Suspense>
      );
    }
    if (screen === 'review') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Daily Review…" />}>
          <ReviewDashboardScreen
            onBack={handleBackToFolders}
            onOpenNote={handleOpenNote}
            onChanged={bumpSidebar}
          />
        </Suspense>
      );
    }
    if (screen === 'toolkit') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading IT Toolkit…" />}>
          <DevToolkitScreen onBack={handleBackToFolders} onOpenNote={handleOpenNote} />
        </Suspense>
      );
    }
    if (screen === 'coding') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Learn Coding Studio…" />}>
          <LearnCodingScreen onBack={handleBackToFolders} onOpenNote={handleOpenNote} />
        </Suspense>
      );
    }
    if (screen === 'subjects') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Subject Studio…" />}>
          <LearnSubjectsScreen onBack={handleBackToFolders} onOpenNote={handleOpenNote} />
        </Suspense>
      );
    }
    if (screen === 'planner') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading School Planner…" />}>
          <StudentHubScreen
            initialTab={plannerInitialTab}
            onBack={handleBackToFolders}
            onOpenNote={handleOpenNote}
            onOpenFolder={handleOpenFolder}
            onOpenExamPaper={handleOpenExamPaper}
            onOpenCourses={handleOpenCourses}
            onOpenAnnouncements={handleOpenAnnouncements}
            onChanged={bumpSidebar}
          />
        </Suspense>
      );
    }
    if (screen === 'courses') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Course Dashboard…" />}>
          <CoursesDashboardScreen
            onBack={handleBackToFolders}
            onOpenNote={handleOpenNote}
            onOpenFolder={handleOpenFolder}
            onOpenExamPaper={handleOpenExamPaper}
            onOpenPlanner={handleOpenPlanner}
            onOpenSyllabus={() => handleOpenSyllabus('courses')}
            onOpenReview={handleOpenReview}
            onOpenSubjects={handleOpenSubjects}
            onChanged={bumpSidebar}
            onRegisterBack={registerOverlayBack}
            initialSection={coursesInitialSection}
            initialOpenCanvasFiles={coursesOpenCanvasFiles}
            onConsumedCanvasFilesOpen={() => setCoursesOpenCanvasFiles(false)}
          />
        </Suspense>
      );
    }
    if (screen === 'syllabus') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading AI Syllabus Studio…" />}>
          <SyllabusStudioScreen
            onBack={() => {
              if (syllabusReturnTo === 'courses') setScreen('courses');
              else if (syllabusReturnTo === 'tools') setScreen('tools');
              else handleBackToFolders();
            }}
            onOpenNote={handleOpenNote}
            onChanged={bumpSidebar}
          />
        </Suspense>
      );
    }
    if (screen === 'tools') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Tools…" />}>
          <ToolsHubScreen
            onOpenCoding={handleOpenCoding}
            onOpenToolkit={handleOpenToolkit}
            onOpenSubjects={handleOpenSubjects}
            onOpenSyllabus={() => handleOpenSyllabus('tools')}
            onOpenGraph={() => {
              setScreen('graph');
              pushHistoryEntry('graph');
            }}
            onOpenThemes={() => handleOpenThemes('folders')}
            onOpenSettings={handleOpenSettings}
            onOpenNote={handleOpenNote}
            onChanged={bumpSidebar}
          />
        </Suspense>
      );
    }
    if (screen === 'graph') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Knowledge Graph…" />}>
          <KnowledgeGraphScreen
            onBack={() => setScreen('tools')}
            onOpenNote={handleOpenNote}
          />
        </Suspense>
      );
    }
    if (screen === 'announcements') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Announcements…" />}>
          <AnnouncementsScreen
            onBack={handleBackToFolders}
            onOpenNote={handleOpenNote}
            onChanged={bumpSidebar}
          />
        </Suspense>
      );
    }
    if (screen === 'exam' && folder) {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Exam Summary…" />}>
          <ExamSummaryScreen
            folder={folder}
            onBack={handleBackToFolders}
            onOpenExamPaper={handleOpenExamPaper}
          />
        </Suspense>
      );
    }
    if (screen === 'trash') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Trash…" />}>
          <TrashScreen onBack={handleBackToFolders} onChanged={bumpSidebar} />
        </Suspense>
      );
    }
    if (screen === 'settings') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Settings…" />}>
          <SettingsScreen
            onBack={handleBackToFolders}
            onDataImported={bumpSidebar}
            onOpenThemes={() => handleOpenThemes('settings')}
            onOpenSetupWizard={() => setOnboardingModal('wizard')}
            onOpenFeatureGuide={() => setOnboardingModal('guide')}
          />
        </Suspense>
      );
    }
    if (screen === 'themes') {
      return (
        <Suspense fallback={<ScreenLoading label="Loading Themes…" />}>
          <ThemeStudioScreen
            onBack={() =>
              themesReturnTo === 'settings' ? setScreen('settings') : handleBackToFolders()
            }
          />
        </Suspense>
      );
    }
    return null;
  };

  const showingSidebarList = Boolean(folder && screen !== 'folders');
  const mainContent = renderMainPanel();
  const showingMainOnMobile = Boolean(mainContent);

  const activeTab =
    screen === 'courses' || screen === 'syllabus' || screen === 'review' || screen === 'subjects'
      ? 'courses'
      : screen === 'planner' || screen === 'announcements'
        ? 'planner'
        : screen === 'tools' || screen === 'coding' || screen === 'toolkit'
          ? 'tools'
          : 'notes';

  const focusedHideNav =
    screen === 'editor' ||
    screen === 'study' ||
    screen === 'exam' ||
    screen === 'exam-paper' ||
    screen === 'settings' ||
    screen === 'themes' ||
    screen === 'trash';

  const handleSelectNavTab = tabId => {
    if (tabId === 'notes') {
      handleBackToFolders();
    } else if (tabId === 'courses') {
      setFolder(null);
      handleOpenCourses();
    } else if (tabId === 'planner') {
      setFolder(null);
      handleOpenPlanner();
    } else if (tabId === 'tools') {
      setFolder(null);
      handleOpenTools();
    }
  };

  // Unified stable shell — resizing across 900px never unmounts NoteEditor or loses state!
  return (
    <div className="app-root">
      {availableUpdate?.hasUpdate && (
        <div className="update-ready-banner" role="region" aria-label="App update available">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 12.5, fontWeight: 750, color: 'var(--text)' }}>
              Update v{availableUpdate.latestVersion} available
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Tap Download APK for the latest fixes &amp; upgrades
            </div>
          </div>
          <a
            href={availableUpdate.downloadUrl || availableUpdate.releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-sm"
            style={{ textDecoration: 'none', flexShrink: 0 }}
          >
            Download
          </a>
          <button
            type="button"
            className="row-action-chip"
            onClick={() => {
              dismissUpdateVersion(availableUpdate.latestVersion);
              setAvailableUpdate(null);
            }}
          >
            Later
          </button>
        </div>
      )}
      <div className={`split-shell${isWide ? ' is-wide' : ''}${!focusedHideNav ? ' has-app-nav' : ''}${isWide && sidebarCollapsed && mainContent ? ' sidebar-collapsed' : ''}`}>
        {isWide && !focusedHideNav && (
          <AppNavShell
            activeTab={activeTab}
            isWide
            unreadAnnCount={navBadges.unreadAnn}
            dueCount={navBadges.dueCards}
            onSelectTab={handleSelectNavTab}
          />
        )}
        <aside className={`split-sidebar${!isWide && showingMainOnMobile ? ' pane-hidden' : ''}`}>
          {showingSidebarList ? (
            <Suspense fallback={<ScreenLoading label="Loading Notes…" />}>
              <NotesListScreen
                folder={folder}
                activeNoteId={note?.id || null}
                refreshKey={sidebarTick}
                onOpenNote={handleOpenNote}
                onBack={handleBackToFolders}
              />
            </Suspense>
          ) : (
            <FoldersScreen
              refreshKey={sidebarTick}
              onOpenFolder={handleOpenFolder}
              onOpenExam={handleOpenExam}
              onOpenNote={handleOpenNote}
              onOpenReview={handleOpenReview}
              onOpenCourses={handleOpenCourses}
              onOpenAnnouncements={handleOpenAnnouncements}
              onOpenPlanner={handleOpenPlanner}
              onOpenSyllabus={handleOpenSyllabus}
              onOpenTrash={handleOpenTrash}
              onOpenSettings={handleOpenSettings}
              onOpenThemes={() => handleOpenThemes('folders')}
              onOpenSetupWizard={() => setOnboardingModal('wizard')}
              onOpenFeatureGuide={() => setOnboardingModal('guide')}
            />
          )}
        </aside>
        <main className={`split-main${!isWide && !showingMainOnMobile ? ' pane-hidden' : ''}`}>
          {isWide && mainContent && (
            <button
              type="button"
              className="tablet-sidebar-toggle"
              onClick={toggleTabletSidebar}
              aria-label={sidebarCollapsed ? 'Show sidebar' : 'Full-screen focus'}
              title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar (Full-screen focus)'}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          )}
          {mainContent || (
            <div className="empty-state">
              <div className="empty-icon">
                <FileText size={28} />
              </div>
              <div className="empty-title">Select a note or start a new one</div>
              <div className="empty-text">
                Choose a folder on the left, open a note to study with AI explanations, or create a fresh note.
              </div>
            </div>
          )}
        </main>
      </div>
      {!isWide && !focusedHideNav && (
        <AppNavShell
          activeTab={activeTab}
          isWide={false}
          unreadAnnCount={navBadges.unreadAnn}
          dueCount={navBadges.dueCards}
          onSelectTab={handleSelectNavTab}
        />
      )}
      {onboardingModal && (
        <Suspense fallback={null}>
          <OnboardingGuideModal
            initialView={onboardingModal}
            onCompleted={({ welcomeNote, welcomeFolder } = {}) => {
              setOnboardingModal(null);
              bumpSidebar();
              if (welcomeNote) {
                handleOpenNote(welcomeNote, welcomeFolder || { id: '__all__', name: 'All Notes' });
              }
            }}
            onNavigate={target => {
              if (target === 'schedule') handleOpenCourses({ section: 'schedule' });
              else if (target === 'announcements') handleOpenAnnouncements();
              else if (target === 'scores') handleOpenPlanner();
              else handleBackToFolders();
            }}
            onOpenNote={handleOpenNote}
            onClose={() => setOnboardingModal(null)}
          />
        </Suspense>
      )}
      {sharedImport && (
        <Suspense fallback={null}>
          <ImportSheet
            initialFile={sharedImport.file || null}
            initialPastedText={sharedImport.text || ''}
            initialTitle={sharedImport.title || ''}
            onImported={(createdNote, targetFolder) => {
              setSharedImport(null);
              bumpSidebar();
              handleOpenNote(createdNote, targetFolder);
            }}
            onImportedToCourse={() => {
              setSharedImport(null);
              bumpSidebar();
              handleOpenCourses();
            }}
            onImportedSchedule={() => {
              setSharedImport(null);
              bumpSidebar();
              handleOpenCourses({ section: 'schedule' });
            }}
            onScanAsCampusMemo={payload => {
              setSharedImport(null);
              setCampusMemoShare({
                file: payload?.file || sharedImport.file || null,
                text: payload?.text || sharedImport.text || '',
              });
            }}
            onClose={() => setSharedImport(null)}
          />
        </Suspense>
      )}
      {campusMemoShare && (
        <Suspense fallback={null}>
          <CampusMemoSheet
            initialFile={campusMemoShare.file || null}
            initialText={campusMemoShare.text || ''}
            onClose={() => setCampusMemoShare(null)}
            onApplied={() => {
              setCampusMemoShare(null);
              bumpSidebar();
            }}
          />
        </Suspense>
      )}
      {bgAiJobs.length > 0 && (
        <button
          type="button"
          className="bg-ai-pill"
          onClick={() => toast(`Running in background: ${bgAiJobs.map(j => j.label).join(' · ')}`, { type: 'info' })}
          title="AI keeps running even when you switch screens"
        >
          <span className="spinner" style={{ width: 12, height: 12 }} />
          <span>
            {bgAiJobs.length === 1 ? bgAiJobs[0].label : `${bgAiJobs.length} AI tasks running`}
          </span>
        </button>
      )}
    </div>
  );
}
