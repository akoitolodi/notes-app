/**
 * [[Wiki-Links]] & Cross-Folder Backlinks — turns Notes by Bai into a
 * connected second brain across unlocked folders while respecting Vault locks.
 */

const WIKI_LINK_RE = /\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]/g;

/** Extract unique target note titles referenced via [[Title]] or [[Title|Alias]]. */
export function extractWikiLinks(text) {
  const str = String(text || '');
  const seen = new Set();
  const out = [];
  let m;
  WIKI_LINK_RE.lastIndex = 0;
  while ((m = WIKI_LINK_RE.exec(str)) !== null) {
    const target = m[1].trim();
    const key = target.toLowerCase();
    if (target && !seen.has(key)) {
      seen.add(key);
      out.push(target);
    }
  }
  return out;
}

/** Find all unlocked, non-trashed notes that contain [[targetNote.title]]. */
export function findBacklinks(targetNote, allNotes = [], hiddenFolderIds = new Set()) {
  const targetTitle = String(targetNote?.title || '').trim().toLowerCase();
  if (!targetTitle) return [];

  const backlinks = [];
  for (const n of allNotes) {
    if (!n || n.trashed || n.id === targetNote.id) continue;
    if (hiddenFolderIds.has(n.folderId)) continue;
    const links = extractWikiLinks(`${n.title || ''}\n${n.body || ''}`);
    if (links.some(t => t.toLowerCase() === targetTitle)) {
      // Grab a short context snippet around the mention
      const body = String(n.body || '');
      const idx = body.toLowerCase().indexOf(`[[${targetTitle}`);
      const snippet =
        idx >= 0
          ? body.slice(Math.max(0, idx - 35), Math.min(body.length, idx + targetTitle.length + 55)).replace(/\n+/g, ' ').trim()
          : body.replace(/\n+/g, ' ').slice(0, 80).trim();
      backlinks.push({
        id: n.id,
        title: n.title || 'Untitled Note',
        folderId: n.folderId,
        snippet,
      });
    }
  }
  return backlinks;
}

/** Resolve [[linked]] titles inside a note into actual unlocked note objects (for Cross-Note RAG). */
export function resolveLinkedNotes(currentNote, allNotes = [], hiddenFolderIds = new Set()) {
  const targets = extractWikiLinks(`${currentNote?.title || ''}\n${currentNote?.body || ''}`);
  if (targets.length === 0) return [];
  const wanted = new Set(targets.map(t => t.toLowerCase()));
  const out = [];
  for (const n of allNotes) {
    if (!n || n.trashed || n.id === currentNote?.id) continue;
    if (hiddenFolderIds.has(n.folderId)) continue;
    const titleLower = String(n.title || '').trim().toLowerCase();
    if (titleLower && wanted.has(titleLower)) {
      out.push(n);
    }
  }
  return out;
}

/** Find a note matching a [[Wiki-Link]] target title (exact case-insensitive match). */
export function findNoteByWikiTitle(title, allNotes = [], hiddenFolderIds = new Set()) {
  const wanted = String(title || '').trim().toLowerCase();
  if (!wanted) return null;
  return (
    allNotes.find(
      n =>
        n &&
        !n.trashed &&
        !hiddenFolderIds.has(n.folderId) &&
        String(n.title || '').trim().toLowerCase() === wanted
    ) || null
  );
}

/**
 * Build a deterministic, vault-safe [[Wiki-Link]] knowledge graph with 2D force-directed coordinates.
 * Strictly excludes trashed notes and locked/vault/decoy folders.
 */
export function buildKnowledgeGraph(
  notes = [],
  folders = [],
  hiddenFolderIds = new Set(),
  { folderId = null, width = 640, height = 440 } = {}
) {
  const blockedIds = new Set(hiddenFolderIds || []);
  const folderNameById = new Map();
  for (const f of folders || []) {
    if (!f) continue;
    if (f.locked || f.isSystemVault || f.isDecoyVault || f.mode === 'vault') {
      blockedIds.add(f.id);
    } else {
      folderNameById.set(f.id, f.name || 'General');
    }
  }

  const visibleNotes = (notes || []).filter(n => {
    if (!n || n.trashed || n.mode === 'vault') return false;
    if (blockedIds.has(n.folderId)) return false;
    if (folderId != null && n.folderId !== folderId) return false;
    return true;
  });

  const byTitleLower = new Map();
  const nodes = visibleNotes.map((n, idx) => {
    const title = String(n.title || 'Untitled Note').trim() || 'Untitled Note';
    const key = title.toLowerCase();
    if (!byTitleLower.has(key)) byTitleLower.set(key, n.id);
    const angle = (idx / Math.max(1, visibleNotes.length)) * Math.PI * 2;
    const radius = Math.min(width, height) * 0.34;
    return {
      id: n.id,
      title,
      folderId: n.folderId,
      folderName: folderNameById.get(n.folderId) || n.subject || 'General',
      inDegree: 0,
      outDegree: 0,
      degree: 0,
      isOrphan: true,
      x: width / 2 + Math.cos(angle) * radius,
      y: height / 2 + Math.sin(angle) * radius,
    };
  });

  const nodeById = new Map(nodes.map(nd => [nd.id, nd]));
  const edges = [];
  const edgeKeys = new Set();
  const unresolved = [];

  for (const n of visibleNotes) {
    const links = extractWikiLinks(`${n.title || ''}\n${n.body || ''}`);
    for (const targetTitle of links) {
      const targetId = byTitleLower.get(targetTitle.toLowerCase());
      if (targetId == null) {
        unresolved.push({ fromId: n.id, fromTitle: n.title || 'Untitled Note', targetTitle });
        continue;
      }
      if (targetId === n.id) continue;
      const ek = `${n.id}->${targetId}`;
      if (edgeKeys.has(ek)) continue;
      edgeKeys.add(ek);
      edges.push({ source: n.id, target: targetId });
      const srcNode = nodeById.get(n.id);
      const dstNode = nodeById.get(targetId);
      if (srcNode) srcNode.outDegree += 1;
      if (dstNode) dstNode.inDegree += 1;
    }
  }

  for (const nd of nodes) {
    nd.degree = nd.inDegree + nd.outDegree;
    nd.isOrphan = nd.degree === 0;
  }

  // Deterministic lightweight force-directed relaxation (fast even on low-end phones)
  const N = nodes.length;
  if (N > 1 && N <= 250) {
    const cx = width / 2;
    const cy = height / 2;
    const area = width * height;
    const k = Math.sqrt(area / Math.max(1, N)) * 0.65;
    const iters = N > 120 ? 35 : 60;

    for (let step = 0; step < iters; step += 1) {
      const dx = new Float64Array(N);
      const dy = new Float64Array(N);
      const temp = Math.max(2, (1 - step / iters) * 24);

      for (let i = 0; i < N; i += 1) {
        for (let j = i + 1; j < N; j += 1) {
          const vx = nodes[i].x - nodes[j].x;
          const vy = nodes[i].y - nodes[j].y;
          const dist = Math.hypot(vx, vy) || 0.01;
          const force = (k * k) / dist;
          const fx = (vx / dist) * force;
          const fy = (vy / dist) * force;
          dx[i] += fx;
          dy[i] += fy;
          dx[j] -= fx;
          dy[j] -= fy;
        }
      }

      const idxById = new Map(nodes.map((nd, idx) => [nd.id, idx]));
      for (const e of edges) {
        const si = idxById.get(e.source);
        const ti = idxById.get(e.target);
        if (si == null || ti == null) continue;
        const vx = nodes[si].x - nodes[ti].x;
        const vy = nodes[si].y - nodes[ti].y;
        const dist = Math.hypot(vx, vy) || 0.01;
        const force = (dist * dist) / (k * 1.4);
        const fx = (vx / dist) * force;
        const fy = (vy / dist) * force;
        dx[si] -= fx;
        dy[si] -= fy;
        dx[ti] += fx;
        dy[ti] += fy;
      }

      for (let i = 0; i < N; i += 1) {
        // Gentle gravity toward center so orphan nodes stay neatly inside the viewport
        dx[i] += (cx - nodes[i].x) * 0.08;
        dy[i] += (cy - nodes[i].y) * 0.08;
        const disp = Math.hypot(dx[i], dy[i]) || 0.01;
        const stepLen = Math.min(disp, temp);
        nodes[i].x = Math.max(36, Math.min(width - 36, nodes[i].x + (dx[i] / disp) * stepLen));
        nodes[i].y = Math.max(36, Math.min(height - 36, nodes[i].y + (dy[i] / disp) * stepLen));
      }
    }
  }

  const orphanCount = nodes.filter(nd => nd.isOrphan).length;
  const topHubs = [...nodes]
    .filter(nd => nd.degree > 0)
    .sort((a, b) => b.degree - a.degree)
    .slice(0, 5);

  return {
    nodes,
    edges,
    unresolved,
    stats: {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      orphanCount,
      unresolvedCount: unresolved.length,
      topHubs,
    },
  };
}
