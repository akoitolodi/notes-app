/**
 * ChatSheet — streaming AI tutor & research assistant grounded in the current
 * note AND sibling notes from the same subject folder (Cross-Note Local RAG).
 *
 * Modes:
 * - Quick (default): 1 single LLM call (free-tier friendly!) + local cross-note RAG
 * - Deep Think: 2-pass Solve → Skeptical Verify with collapsible reasoning drawer
 * - Research: Zero-key multi-step Wikipedia + OpenAlex papers (+ optional Tavily)
 * - Socratic: Guides with probing questions instead of spoon-feeding answers
 */
import { useState, useRef, useEffect } from 'react';
import {
  ArrowLeft,
  Brain,
  BookOpen,
  Compass,
  Send,
  Square,
  Copy,
  Plus,
  FilePlus2,
  ExternalLink,
  MessageSquare,
  Trash2,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Link2,
  Paperclip,
  X,
  FileText,
} from 'lucide-react';
import { chatWithNote } from '../lib/aiFeatures';
import {
  startAiJob,
  cancelAiJob,
  getAiJob,
  clearAiJob,
  subscribeAiJobs,
} from '../lib/aiTaskRunner';
import { getModeMeta } from '../lib/noteModes';
import { getLearnerContextDigest } from '../lib/learnerMemory';
import { resolveLinkedNotes } from '../lib/wikiLinks';
import { db, getHiddenLockedFolderIds, getZeroAiFolderIds } from '../store/db';
import MarkdownContent from './ui/MarkdownContent';
import { useDialog } from './ui/DialogProvider';

function friendlyError(err) {
  const m = String(err?.message || err || '');
  if (/429|rate.?limit|quota|too many/i.test(m)) {
    return 'Rate limit hit on the free tier. Wait a moment, tap Retry, or add a backup provider key in Settings.';
  }
  if (/401|403|unauthori[sz]ed|invalid.*key|api key/i.test(m)) {
    return 'The API key was rejected. Check your key in Settings → AI Backend.';
  }
  if (/404|410|model/i.test(m) && /retired|not found|does not exist|unknown/i.test(m)) {
    return 'This AI model is no longer available. Pick another model in Settings → AI Backend.';
  }
  if (/can.?t reach|failed to fetch|network|load failed/i.test(m)) {
    return "Can't reach the AI. Check your internet, or that the Termux server is running.";
  }
  if (/timeout|timed out|aborted/i.test(m)) {
    return 'The AI took too long to respond. Tap Retry.';
  }
  if (/5\d\d/.test(m)) {
    return 'The AI service had a temporary issue. Tap Retry in a moment.';
  }
  return m || 'Something went wrong. Tap Retry.';
}

function cleanHistory(chat) {
  const out = [];
  for (const m of chat || []) {
    if (m.role === 'assistant' && /^⚠/.test(m.content || '')) {
      if (out.length && out[out.length - 1].role === 'user') out.pop();
    } else if (m && (m.role === 'user' || m.role === 'assistant')) {
      out.push(m);
    }
  }
  return out;
}

function ReasoningDrawer({ reasoning, verified, live = false }) {
  const [open, setOpen] = useState(live);
  return (
    <div className="reasoning-wrap">
      <button
        type="button"
        className="reasoning-toggle"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
      >
        <span className="flex items-center gap-6">
          {live ? (
            <span className="spinner" style={{ width: 13, height: 13 }} />
          ) : (
            <ShieldCheck size={14} style={{ color: 'var(--ok)' }} />
          )}
          <span>
            {live
              ? 'Thinking live… (tap to view)'
              : verified
                ? 'Logic checked · View thinking'
                : 'View thinking'}
          </span>
        </span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="reasoning-body">
          <MarkdownContent text={reasoning} />
        </div>
      )}
    </div>
  );
}

export default function ChatSheet({
  note,
  subject,
  noteMode = 'study',
  style,
  onClose,
  onSave,
  onAppendToNote,
  onCreateNoteFromChat,
}) {
  const { confirm, toast } = useDialog();
  const modeMeta = getModeMeta(noteMode);
  const starterPrompts = modeMeta.chatStarters;
  const jobKey = `chat:${note?.id ?? 'draft'}`;
  const [messages, setMessages] = useState(() => cleanHistory(note?.chat));
  const [siblingNotes, setSiblingNotes] = useState([]);
  const [learnerContext, setLearnerContext] = useState('');
  const [pending, setPending] = useState(() => getAiJob(jobKey)?.meta?.question || null);
  const [streamingText, setStreamingText] = useState(() => getAiJob(jobKey)?.streamingText || '');
  const [liveReasoning, setLiveReasoning] = useState(() => getAiJob(jobKey)?.reasoningText || '');
  const [statusLabel, setStatusLabel] = useState(() => getAiJob(jobKey)?.statusLabel || '');
  const [routeNotice, setRouteNotice] = useState(() => getAiJob(jobKey)?.routeNotice || '');
  const [error, setError] = useState(null);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState([]); // [{ id, kind: 'image'|'doc', name, dataUrl?, text?, chars? }]
  const [readingFile, setReadingFile] = useState(false);
  const [busy, setBusy] = useState(() => getAiJob(jobKey)?.status === 'running');
  const [deepOn, setDeepOn] = useState(false);
  const [researchOn, setResearchOn] = useState(false);
  const [socraticOn, setSocraticOn] = useState(false);

  const listRef = useRef(null);
  const inputRef = useRef(null);
  const attachInputRef = useRef(null);

  // Load sibling folder notes + explicitly [[Wiki-Linked]] notes across unlocked folders for Cross-Note RAG
  // Strictly excludes Zero-AI Vault folders (Passwords & Keys) even when the vault is unlocked!
  useEffect(() => {
    let live = true;
    Promise.all([db.notes.toArray(), getHiddenLockedFolderIds(), getZeroAiFolderIds()])
      .then(([allNotes, hiddenIds, zeroAiIds]) => {
        if (!live) return;
        const excludedFolderIds = new Set([...hiddenIds, ...zeroAiIds]);
        const safeNotes = allNotes.filter(
          n => n && !n.trashed && n.mode !== 'vault' && !excludedFolderIds.has(n.folderId)
        );
        const siblings =
          typeof note?.folderId === 'number' && !excludedFolderIds.has(note.folderId)
            ? safeNotes.filter(n => n.folderId === note.folderId && n.id !== note.id)
            : [];
        const linked = resolveLinkedNotes(note, safeNotes, excludedFolderIds);
        const byId = new Map();
        [...linked, ...siblings].forEach(n => byId.set(n.id, n));
        setSiblingNotes([...byId.values()]);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [note?.folderId, note?.id, note?.body]);

  // Load DeepTutor Persistent Learner Memory for this subject (skipped for journal & vault)
  useEffect(() => {
    if (noteMode === 'journal' || noteMode === 'vault') {
      setLearnerContext('');
      return undefined;
    }
    let live = true;
    getLearnerContextDigest(note?.subject || subject)
      .then(ctx => {
        if (live) setLearnerContext(ctx);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [note?.subject, subject, noteMode]);

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, pending, streamingText, liveReasoning, statusLabel, error]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(130, Math.max(44, el.scrollHeight))}px`;
  }, [input]);

  // Reload latest DB chat on mount (picks up background answers completed while sheet was closed)
  useEffect(() => {
    let live = true;
    if (note?.id) {
      db.notes
        .get(note.id)
        .then(fresh => {
          if (live && fresh && Array.isArray(fresh.chat)) {
            setMessages(cleanHistory(fresh.chat));
          }
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [note?.id]);

  // Subscribe to background job updates for this note — NEVER abort on unmount!
  useEffect(() => {
    const syncJob = () => {
      const job = getAiJob(jobKey);
      if (!job) return;
      if (job.status === 'running') {
        setBusy(true);
        setPending(job.meta?.question || null);
        setStreamingText(job.streamingText || '');
        setLiveReasoning(job.reasoningText || '');
        setStatusLabel(job.statusLabel || 'Thinking…');
        setRouteNotice(job.routeNotice || '');
        setError(null);
      } else if (job.status === 'done') {
        if (Array.isArray(job.result?.savedMessages)) {
          setMessages(job.result.savedMessages);
        }
        setBusy(false);
        setPending(null);
        setStreamingText('');
        setLiveReasoning('');
        setStatusLabel('');
        clearAiJob(jobKey);
      } else if (job.status === 'error') {
        setBusy(false);
        setError(friendlyError(job.error));
        clearAiJob(jobKey);
      } else if (job.status === 'cancelled') {
        setBusy(false);
        setPending(null);
        setStreamingText('');
        setLiveReasoning('');
        setStatusLabel('');
        clearAiJob(jobKey);
      }
    };
    syncJob();
    return subscribeAiJobs(syncJob);
  }, [jobKey]);

  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const stopGeneration = () => {
    cancelAiJob(jobKey);
  };

  const handleAttachFiles = async fileList => {
    const picked = Array.from(fileList || []).filter(Boolean);
    if (picked.length === 0) return;
    if (attachments.length >= 3) {
      toast('Max 3 attachments per message', { type: 'info' });
      return;
    }
    setReadingFile(true);
    try {
      const slotsLeft = 3 - attachments.length;
      const nextItems = [];
      for (const f of picked.slice(0, slotsLeft)) {
        const fname = f.name || 'file';
        const isImg =
          /^image\//i.test(f.type || '') || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(fname);
        if (isImg) {
          const rawUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error(`Could not read ${fname}`));
            reader.readAsDataURL(f);
          });
          let finalUrl = rawUrl;
          try {
            const { compressImage } = await import('./ImageManager');
            finalUrl = await compressImage(rawUrl);
          } catch {
            // fallback to uncompressed dataUrl
          }
          nextItems.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'image',
            name: fname,
            dataUrl: finalUrl,
          });
        } else if (/\.(pdf|docx|pptx?|md|txt)$/i.test(fname)) {
          const { extractDocument } = await import('../lib/docImporter');
          const doc = await extractDocument(f);
          const text = String(doc?.markdown || '').trim();
          if (!text) {
            toast(`No readable text found in ${fname}`, { type: 'error' });
            continue;
          }
          nextItems.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'doc',
            name: fname,
            text,
            chars: text.length,
          });
        } else {
          const text = String(await f.text()).trim();
          if (!text) {
            toast(`${fname} is empty`, { type: 'error' });
            continue;
          }
          nextItems.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'doc',
            name: fname,
            text,
            chars: text.length,
          });
        }
      }
      if (nextItems.length > 0) {
        setAttachments(prev => [...prev, ...nextItems].slice(0, 3));
      }
    } catch (err) {
      toast(err.message || 'Could not read attached file', { type: 'error' });
    } finally {
      setReadingFile(false);
    }
  };

  const ask = async (q, overrideOpts = {}) => {
    const attachedSnapshot = Array.isArray(overrideOpts.attachments)
      ? overrideOpts.attachments
      : [...attachments];
    const rawQ = String(q || '').trim();
    const question =
      rawQ ||
      (attachedSnapshot.length > 0
        ? `Analyze and explain the attached ${attachedSnapshot.length === 1 ? 'file' : 'files'} cleanly.`
        : '');
    if (!question || busy) return;

    const attachedMeta = attachedSnapshot.map(a => ({ name: a.name, kind: a.kind }));
    const useDeep = overrideOpts.deep ?? deepOn;
    const useResearch = overrideOpts.research ?? researchOn;
    const useSocratic = overrideOpts.socratic ?? socraticOn;
    const historySnapshot = [...messages];

    setError(null);
    setPending({ text: question, attachments: attachedMeta });
    if (!overrideOpts.keepAttachments) setAttachments([]);
    setStreamingText('');
    setLiveReasoning('');
    setRouteNotice('');
    setStatusLabel(
      useResearch
        ? 'Planning research queries…'
        : useSocratic
          ? 'Preparing guiding question…'
          : 'Thinking…'
    );
    setBusy(true);

    try {
      await startAiJob({
        key: jobKey,
        label: `AI Chat · ${note?.title || 'Note'}`,
        meta: { type: 'chat', noteId: note?.id || null, question, attachments: attachedMeta },
        runner: async ({ signal, setStatus, setStreamingText: pushStream, setReasoningText, setRouteNotice: pushRoute }) => {
          let switchedRoute = '';
          let lastPartial = '';
          setStatus(
            useResearch
              ? 'Planning research queries…'
              : useSocratic
                ? 'Preparing guiding question…'
                : 'Thinking…'
          );

          try {
            const res = await chatWithNote({
              note: note.body,
              title: note.title,
              subject: note.subject || subject,
              noteMode,
              siblingNotes,
              learnerContext,
              history: historySnapshot,
              question,
              attachments: attachedSnapshot,
              style,
              deep: useDeep,
              research: useResearch,
              socratic: useSocratic,
              signal,
              onStatus: label => setStatus(label),
              onFallback: providerName => toast(`Switched to ${providerName}`),
              onRouteSwitch: info => {
                const noteStr = info?.degraded
                  ? `Auto-switched to ${info.toName} (${info.toModel}) for speed`
                  : `Auto-switched to ${info.toName} (${info.toModel})`;
                switchedRoute = noteStr;
                pushRoute(noteStr);
              },
              onReasoning: r => setReasoningText(r),
              onToken: partial => {
                lastPartial = partial;
                pushStream(partial);
              },
            });

            const assistantMsg = {
              role: 'assistant',
              content: res.text,
              ...(switchedRoute ? { routeNote: switchedRoute } : {}),
              ...(res.reasoning ? { reasoning: res.reasoning, verified: res.verified } : {}),
              ...(res.sources?.length ? { sources: res.sources } : {}),
              ...(res.relatedNotes?.length ? { relatedNotes: res.relatedNotes } : {}),
            };

            const userMsg = {
              role: 'user',
              content: question,
              ...(attachedMeta.length > 0 ? { attachments: attachedMeta } : {}),
            };

            // Read latest persisted chat so concurrent background updates never clobber
            let baseHistory = historySnapshot;
            if (note?.id) {
              const latest = await db.notes.get(note.id).catch(() => null);
              if (latest && Array.isArray(latest.chat)) baseHistory = cleanHistory(latest.chat);
            }
            const done = [...baseHistory, userMsg, assistantMsg];
            if (note?.id) {
              await db.notes.update(note.id, { chat: done, updatedAt: Date.now() }).catch(() => {});
            }
            onSave?.(done);
            if (res.truncated) {
              toast('Note is very long — answer used the first 8,000 characters');
            }
            return { savedMessages: done, noteId: note?.id || null };
          } catch (err) {
            if (err?.isCancelled && lastPartial.trim()) {
              let baseHistory = historySnapshot;
              if (note?.id) {
                const latest = await db.notes.get(note.id).catch(() => null);
                if (latest && Array.isArray(latest.chat)) baseHistory = cleanHistory(latest.chat);
              }
              const done = [
                ...baseHistory,
                { role: 'user', content: question, ...(attachedMeta.length > 0 ? { attachments: attachedMeta } : {}) },
                { role: 'assistant', content: `${lastPartial.trim()}\n\n_(stopped)_` },
              ];
              if (note?.id) {
                await db.notes.update(note.id, { chat: done, updatedAt: Date.now() }).catch(() => {});
              }
              setMessages(done);
              onSave?.(done);
            }
            throw err;
          }
        },
      });
    } catch {
      // Handled by subscribeAiJobs
    }
  };

  const send = () => {
    const q = input.trim();
    if ((!q && attachments.length === 0) || busy) return;
    setInput('');
    ask(q);
  };

  const clearChat = async () => {
    if (busy) return;
    const ok = await confirm({
      title: 'Clear conversation?',
      message: 'All chat messages for this note will be removed.',
      confirmLabel: 'Clear chat',
      destructive: true,
    });
    if (!ok) return;
    setMessages([]);
    setPending(null);
    setStreamingText('');
    setError(null);
    onSave?.([]);
  };

  const copyText = async text => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied answer');
    } catch {
      toast('Could not copy', { type: 'error' });
    }
  };

  const empty = messages.length === 0 && !pending;

  return (
    <div className="chat-overlay" role="dialog" aria-modal="true" aria-label="Chat with note">
      <header className="chat-header">
        <button type="button" className="navbar-btn" onClick={onClose} aria-label="Close chat">
          <ArrowLeft size={20} />
        </button>
        <div className="chat-head-text">
          <div className="chat-title">AI Tutor & Research</div>
          <div className="chat-sub">
            {note?.title || 'Untitled'}
            {siblingNotes.length > 0 ? ` · ${siblingNotes.length} folder notes linked` : ''}
            {learnerContext ? ' · DeepTutor Memory' : ''}
          </div>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={clearChat}
            disabled={busy}
          >
            <Trash2 size={14} /> Clear
          </button>
        )}
      </header>

      <div className="chat-messages" ref={listRef}>
        {empty && (
          <div className="empty-state">
            <div className="empty-icon">
              <MessageSquare size={26} />
            </div>
            <div className="empty-title">
              {noteMode === 'journal'
                ? 'A calm space to unpack your thoughts'
                : noteMode === 'explore'
                  ? 'Explore mechanisms, myths & deeper questions'
                  : noteMode === 'code'
                    ? 'Trace, debug & sharpen your technical notes'
                    : 'Think deeper & research your notes'}
            </div>
            <div className="empty-text">
              {noteMode === 'journal'
                ? 'No quizzes, grading, or mistake flags — just a grounded conversation about what you wrote.'
                : 'Connects related & [[linked]] notes automatically. Use Deep Think for 2-pass verified logic, Research for Wikipedia & papers, or Socratic mode.'}
            </div>
            <div className="chat-starters">
              {starterPrompts.map(promptText => (
                <button
                  key={promptText}
                  type="button"
                  className="chat-starter-btn"
                  onClick={() => {
                    const isRes = promptText.toLowerCase().includes('research');
                    if (isRes) setResearchOn(true);
                    ask(promptText, isRes ? { research: true } : {});
                  }}
                >
                  {promptText}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={`chat-msg ${m.role}`}>
            {m.role === 'assistant' ? (
              <>
                {m.routeNote && (
                  <div className="route-switch-pill">{m.routeNote}</div>
                )}

                {m.reasoning && (
                  <ReasoningDrawer reasoning={m.reasoning} verified={m.verified} />
                )}

                <MarkdownContent text={m.content} sources={m.sources || null} />

                {m.relatedNotes && m.relatedNotes.length > 0 && (
                  <div className="connected-notes-row">
                    <Link2 size={12} />
                    <span>Connected notes: {m.relatedNotes.join(', ')}</span>
                  </div>
                )}

                {m.sources && m.sources.length > 0 && (
                  <div className="chat-sources">
                    {m.sources.map(src => (
                      <a
                        key={src.index}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="chat-source-link"
                        title={src.title}
                      >
                        <span className={`source-kind-badge kind-${src.kind || 'web'}`}>
                          {src.kind === 'paper'
                            ? `Paper${src.year ? ` ${src.year}` : ''}`
                            : src.kind === 'wiki'
                              ? 'Wiki'
                              : src.kind === 'qa'
                                ? 'Q&A'
                                : src.kind === 'book'
                                  ? 'Book'
                                  : src.kind === 'docs'
                                    ? 'Docs'
                                    : 'Web'}
                        </span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          [{src.index}] {src.title}
                        </span>
                        <ExternalLink size={11} style={{ flexShrink: 0 }} />
                      </a>
                    ))}
                  </div>
                )}

                <div className="chat-msg-actions">
                  <button
                    type="button"
                    className="chat-msg-action"
                    onClick={() => copyText(m.content)}
                  >
                    <Copy size={12} /> Copy
                  </button>
                  {onAppendToNote && (
                    <button
                      type="button"
                      className="chat-msg-action"
                      onClick={() => onAppendToNote(m.content)}
                    >
                      <Plus size={13} /> Add to note
                    </button>
                  )}
                  {onCreateNoteFromChat && (
                    <button
                      type="button"
                      className="chat-msg-action"
                      onClick={() => {
                        const prevUser = messages[i - 1]?.content || 'Research Note';
                        onCreateNoteFromChat(prevUser, m.content, m.sources);
                      }}
                    >
                      <FilePlus2 size={13} /> Save as note
                    </button>
                  )}
                  {m.verified && !busy && (
                    <button
                      type="button"
                      className="chat-msg-action"
                      onClick={() =>
                        ask('Give me one similar practice problem to test if I truly understood that, and wait for my answer.', {
                          socratic: true,
                          deep: false,
                        })
                      }
                    >
                      <Brain size={12} /> Practice similar
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                  <div className="chat-msg-attachments">
                    {m.attachments.map((att, aIdx) => (
                      <span key={aIdx} className="chat-msg-att-pill">
                        <FileText size={10} /> {att.name}
                      </span>
                    ))}
                  </div>
                )}
                {m.content}
              </>
            )}
          </div>
        ))}

        {pending && (
          <div className="chat-msg user">
            {Array.isArray(pending?.attachments) && pending.attachments.length > 0 && (
              <div className="chat-msg-attachments">
                {pending.attachments.map((att, aIdx) => (
                  <span key={aIdx} className="chat-msg-att-pill">
                    <FileText size={10} /> {att.name}
                  </span>
                ))}
              </div>
            )}
            {typeof pending === 'string' ? pending : pending?.text}
          </div>
        )}

        {busy && (
          <div className="chat-msg assistant">
            {routeNotice && <div className="route-switch-pill">{routeNotice}</div>}
            {liveReasoning && <ReasoningDrawer reasoning={liveReasoning} live />}
            {streamingText ? (
              <MarkdownContent text={streamingText} />
            ) : (
              <div className="flex items-center gap-8">
                <span className="spinner" style={{ width: 14, height: 14 }} />
                <span>{statusLabel || 'Thinking…'}</span>
              </div>
            )}
          </div>
        )}

        {error && !busy && (
          <div className="chat-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => ask(typeof pending === 'string' ? pending : pending?.text || '')}
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {attachments.length > 0 && (
        <div className="chat-attach-strip">
          {attachments.map(att => (
            <div key={att.id} className="chat-attach-chip">
              {att.kind === 'image' ? (
                <img src={att.dataUrl} alt={att.name} className="chat-attach-thumb" />
              ) : (
                <FileText size={14} style={{ flexShrink: 0 }} />
              )}
              <span title={att.name}>{att.name}</span>
              <button
                type="button"
                className="chat-attach-remove"
                aria-label={`Remove ${att.name}`}
                onClick={() => setAttachments(prev => prev.filter(x => x.id !== att.id))}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="chat-toggles">
        <button
          type="button"
          className={`chat-chip${deepOn ? ' active' : ''}`}
          onClick={() => {
            setDeepOn(d => {
              if (!d) setSocraticOn(false);
              return !d;
            });
          }}
          aria-pressed={deepOn}
          title="2-pass Solve → Skeptical Verify for stronger logic & math"
        >
          <Brain size={14} /> Deep Think
        </button>
        <button
          type="button"
          className={`chat-chip${researchOn ? ' active' : ''}`}
          onClick={() => setResearchOn(r => !r)}
          aria-pressed={researchOn}
          title="Searches Wikipedia, OpenAlex academic papers & optional Tavily web"
        >
          <BookOpen size={14} /> Research
        </button>
        <button
          type="button"
          className={`chat-chip${socraticOn ? ' active' : ''}`}
          onClick={() => {
            setSocraticOn(s => {
              if (!s) setDeepOn(false);
              return !s;
            });
          }}
          aria-pressed={socraticOn}
          title="Guides you with probing questions to build critical thinking"
        >
          <Compass size={14} /> Socratic
        </button>
      </div>

      <div className="chat-input-bar">
        <input
          ref={attachInputRef}
          type="file"
          accept="image/*,.pdf,.docx,.pptx,.ppt,.md,.txt,.csv,.json,.js,.ts,.jsx,.tsx,.py,.java,.c,.cpp,.html,.css,.sql,.xml"
          multiple
          style={{ display: 'none' }}
          onChange={e => {
            const files = e.target.files;
            if (files?.length) handleAttachFiles(files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="chat-attach-btn"
          disabled={busy || readingFile}
          onClick={() => attachInputRef.current?.click()}
          aria-label="Attach image, PDF, DOCX, PPTX, or text/code file"
          title="Attach Photo, PDF, DOCX, PPTX, TXT, CSV, JSON or Code"
        >
          {readingFile ? (
            <span className="spinner" style={{ width: 14, height: 14 }} />
          ) : (
            <Paperclip size={17} />
          )}
        </button>
        <textarea
          ref={inputRef}
          rows={1}
          className="chat-input"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={
            socraticOn
              ? 'Share your reasoning or ask for a hint…'
              : researchOn
                ? 'Enter a topic or question to research…'
                : 'Ask a question or attach photo/PDF…'
          }
          autoFocus
        />
        {busy ? (
          <button
            type="button"
            className="chat-send stop"
            onClick={stopGeneration}
            aria-label="Stop generating"
            title="Stop generating"
          >
            <Square size={16} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            className="chat-send"
            onClick={send}
            disabled={!input.trim() && attachments.length === 0}
            aria-label="Send message"
          >
            <Send size={17} />
          </button>
        )}
      </div>
    </div>
  );
}
