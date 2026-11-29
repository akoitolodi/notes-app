/**
 * aiTaskRunner — App-level singleton Background AI Task Manager.
 * Decouples long-running AI requests (Chat, Research, Syllabus, Practical Labs)
 * from component mount/unmount lifecycles so navigating away keeps jobs alive,
 * auto-saves results to IndexedDB, allows safe concurrent jobs on different items,
 * and re-attaches live streams whenever the user returns.
 */

const jobs = new Map();
const listeners = new Set();
const doneListeners = new Set();

function snapshot(job) {
  if (!job) return null;
  return {
    key: job.key,
    label: job.label,
    meta: job.meta,
    status: job.status, // running | done | error | cancelled
    statusLabel: job.statusLabel,
    streamingText: job.streamingText,
    reasoningText: job.reasoningText,
    routeNotice: job.routeNotice,
    error: job.error,
    result: job.result,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

function notify() {
  const active = listActiveAiJobs();
  for (const fn of listeners) {
    try {
      fn(active);
    } catch {
      // non-fatal subscriber error
    }
  }
}

function notifyDone(payload) {
  for (const fn of doneListeners) {
    try {
      fn(payload);
    } catch {
      // non-fatal subscriber error
    }
  }
}

export function getAiJob(key) {
  return snapshot(jobs.get(String(key || '')));
}

export function listActiveAiJobs() {
  const out = [];
  for (const job of jobs.values()) {
    if (job.status === 'running') out.push(snapshot(job));
  }
  return out;
}

export function subscribeAiJobs(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  try {
    fn(listActiveAiJobs());
  } catch {
    // ignore initial notify error
  }
  return () => listeners.delete(fn);
}

export function subscribeAiJobDone(fn) {
  if (typeof fn !== 'function') return () => {};
  doneListeners.add(fn);
  return () => doneListeners.delete(fn);
}

export function cancelAiJob(key) {
  const k = String(key || '');
  const job = jobs.get(k);
  if (!job || job.status !== 'running') return false;
  job.status = 'cancelled';
  try {
    job.controller.abort();
  } catch {
    // ignore
  }
  notify();
  return true;
}

export function clearAiJob(key) {
  const k = String(key || '');
  const existed = jobs.delete(k);
  if (existed) notify();
  return existed;
}

export function startAiJob({ key, label = 'AI Task', meta = {}, runner }) {
  const k = String(key || `job:${Date.now()}`);
  const prev = jobs.get(k);
  if (prev && prev.status === 'running') {
    try {
      prev.controller.abort();
    } catch {
      // ignore
    }
  }

  const controller = new AbortController();
  const job = {
    key: k,
    label: String(label || 'AI Task'),
    meta: meta && typeof meta === 'object' ? meta : {},
    status: 'running',
    statusLabel: 'Thinking…',
    streamingText: '',
    reasoningText: '',
    routeNotice: '',
    error: null,
    result: null,
    startedAt: Date.now(),
    finishedAt: null,
    controller,
  };
  jobs.set(k, job);
  notify();

  const ctx = {
    signal: controller.signal,
    setStatus: s => {
      if (jobs.get(k) !== job || job.status !== 'running') return;
      job.statusLabel = String(s || '');
      notify();
    },
    setStreamingText: t => {
      if (jobs.get(k) !== job || job.status !== 'running') return;
      job.streamingText = String(t || '');
      notify();
    },
    setReasoningText: r => {
      if (jobs.get(k) !== job || job.status !== 'running') return;
      job.reasoningText = String(r || '');
      notify();
    },
    setRouteNotice: msg => {
      if (jobs.get(k) !== job || job.status !== 'running') return;
      job.routeNotice = String(msg || '');
      notify();
    },
  };

  return (async () => {
    try {
      const result = await runner(ctx);
      if (jobs.get(k) !== job) return result;
      job.status = 'done';
      job.result = result;
      job.finishedAt = Date.now();
      notify();
      notifyDone(snapshot(job));
      return result;
    } catch (err) {
      if (jobs.get(k) !== job) throw err;
      job.finishedAt = Date.now();
      if (err?.isCancelled || controller.signal.aborted) {
        job.status = 'cancelled';
        const cErr = err?.isCancelled ? err : Object.assign(new Error('Cancelled'), { isCancelled: true });
        notify();
        throw cErr;
      }
      job.status = 'error';
      job.error = err;
      notify();
      throw err;
    }
  })();
}
