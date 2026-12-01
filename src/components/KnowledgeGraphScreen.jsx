/**
 * KnowledgeGraphScreen — Interactive [[Wiki-Link]] visual topic map.
 * Shows how notes connect across folders, highlights hub topics & orphan notes,
 * and opens any note directly on tap. Respects Hidden Vault isolation.
 */
import { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, Network, ZoomIn, ZoomOut, RotateCcw, ExternalLink, Eye, EyeOff } from 'lucide-react';
import { db, getNote, getHiddenLockedFolderIds } from '../store/db';
import { buildKnowledgeGraph } from '../lib/wikiLinks';

const FOLDER_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#ef4444',
  '#84cc16',
];

export default function KnowledgeGraphScreen({ onBack, onOpenNote }) {
  const [notes, setNotes] = useState([]);
  const [folders, setFolders] = useState([]);
  const [hiddenIds, setHiddenIds] = useState(() => new Set());
  const [folderFilter, setFolderFilter] = useState('all');
  const [showOrphans, setShowOrphans] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    Promise.all([
      db.notes.toArray().catch(() => []),
      db.folders.toArray().catch(() => []),
      getHiddenLockedFolderIds({ forceAll: true }).catch(() => new Set()),
    ]).then(([nList, fList, hIds]) => {
      if (!alive) return;
      const blocked = new Set(hIds);
      for (const f of fList) {
        if (f && (f.locked || f.isSystemVault || f.isDecoyVault || f.mode === 'vault')) {
          blocked.add(f.id);
        }
      }
      setNotes(nList);
      setFolders(fList.filter(f => f && !blocked.has(f.id)));
      setHiddenIds(blocked);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  const graph = useMemo(() => {
    const fid = folderFilter === 'all' ? null : Number(folderFilter);
    return buildKnowledgeGraph(notes, folders, hiddenIds, { folderId: fid, width: 640, height: 440 });
  }, [notes, folders, hiddenIds, folderFilter]);

  const visibleNodes = useMemo(
    () => (showOrphans ? graph.nodes : graph.nodes.filter(n => !n.isOrphan)),
    [graph.nodes, showOrphans]
  );

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map(n => n.id)), [visibleNodes]);
  const nodeById = useMemo(() => new Map(visibleNodes.map(n => [n.id, n])), [visibleNodes]);

  const folderColor = useMemo(() => {
    const map = new Map();
    folders.forEach((f, idx) => map.set(f.id, FOLDER_PALETTE[idx % FOLDER_PALETTE.length]));
    return map;
  }, [folders]);

  const selectedNode = selectedId != null ? nodeById.get(selectedId) || null : null;

  const connectedToSelected = useMemo(() => {
    if (!selectedNode) return new Set();
    const set = new Set([selectedNode.id]);
    for (const e of graph.edges) {
      if (e.source === selectedNode.id) set.add(e.target);
      if (e.target === selectedNode.id) set.add(e.source);
    }
    return set;
  }, [selectedNode, graph.edges]);

  const handleOpenSelected = async () => {
    if (!selectedNode) return;
    const full = await getNote(selectedNode.id);
    if (!full) return;
    const f = folders.find(x => x.id === full.folderId) || { id: '__all__', name: selectedNode.folderName };
    onOpenNote?.(full, f);
  };

  return (
    <div className="screen list-pad-bottom">
      <header className="navbar">
        <button type="button" className="navbar-btn navbar-back" onClick={onBack}>
          <ChevronLeft size={20} /> Back
        </button>
        <span className="navbar-title flex items-center gap-6">
          <Network size={16} /> Knowledge Graph
        </span>
        <div className="flex items-center gap-4">
          <button
            type="button"
            className="navbar-btn"
            aria-label="Zoom out"
            onClick={() => setZoom(z => Math.max(0.6, +(z - 0.2).toFixed(2)))}
          >
            <ZoomOut size={16} />
          </button>
          <button
            type="button"
            className="navbar-btn"
            aria-label="Zoom in"
            onClick={() => setZoom(z => Math.min(2.2, +(z + 0.2).toFixed(2)))}
          >
            <ZoomIn size={16} />
          </button>
          <button
            type="button"
            className="navbar-btn"
            aria-label="Reset zoom"
            onClick={() => {
              setZoom(1);
              setSelectedId(null);
            }}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </header>

      <div className="list-group" style={{ padding: 12, marginTop: 8 }}>
        <div className="flex items-center gap-8" style={{ flexWrap: 'wrap' }}>
          <select
            className="ai-input"
            style={{ marginTop: 0, flex: 1, minWidth: 160 }}
            value={folderFilter}
            onChange={e => {
              setFolderFilter(e.target.value);
              setSelectedId(null);
            }}
            aria-label="Filter graph by folder"
          >
            <option value="all">All Folders ({graph.stats.totalNodes} notes)</option>
            {folders.map(f => (
              <option key={f.id} value={String(f.id)}>
                {f.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowOrphans(v => !v)}
          >
            {showOrphans ? <Eye size={14} /> : <EyeOff size={14} />}
            {showOrphans ? 'Hide Orphans' : 'Show Orphans'}
          </button>
        </div>

        <div className="settings-tip" style={{ marginTop: 8, marginBottom: 0 }}>
          <strong>{graph.stats.totalNodes}</strong> notes · <strong>{graph.stats.totalEdges}</strong>{' '}
          <code>[[Wiki-Links]]</code> · <strong>{graph.stats.orphanCount}</strong> unlinked
          {graph.stats.unresolvedCount > 0 ? ` · ${graph.stats.unresolvedCount} uncreated link(s)` : ''}
        </div>
      </div>

      <div
        className="list-group"
        style={{
          marginTop: 10,
          padding: 8,
          overflow: 'auto',
          minHeight: 340,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {loading ? (
          <div className="settings-tip">Building knowledge graph…</div>
        ) : visibleNodes.length === 0 ? (
          <div className="settings-tip" style={{ textAlign: 'center', padding: 20 }}>
            No notes to plot yet. Link notes together using <code>[[Note Title]]</code> inside any note!
          </div>
        ) : (
          <svg
            viewBox="0 0 640 440"
            style={{
              width: `${Math.round(100 * zoom)}%`,
              maxWidth: 'none',
              height: 'auto',
              minHeight: 320,
              display: 'block',
            }}
          >
            {graph.edges.map((e, i) => {
              if (!visibleNodeIds.has(e.source) || !visibleNodeIds.has(e.target)) return null;
              const s = nodeById.get(e.source);
              const t = nodeById.get(e.target);
              if (!s || !t) return null;
              const active = !selectedNode || (e.source === selectedNode.id || e.target === selectedNode.id);
              return (
                <line
                  key={i}
                  x1={s.x}
                  y1={s.y}
                  x2={t.x}
                  y2={t.y}
                  stroke="currentColor"
                  strokeOpacity={active ? 0.45 : 0.1}
                  strokeWidth={active && selectedNode ? 2 : 1.2}
                />
              );
            })}

            {visibleNodes.map(nd => {
              const r = Math.min(18, 7 + nd.degree * 2.2);
              const fill = folderColor.get(nd.folderId) || '#3b82f6';
              const isSelected = selectedNode?.id === nd.id;
              const dimmed = selectedNode && !connectedToSelected.has(nd.id);
              return (
                <g
                  key={nd.id}
                  style={{ cursor: 'pointer', opacity: dimmed ? 0.25 : 1 }}
                  onClick={() => setSelectedId(nd.id)}
                >
                  <circle
                    cx={nd.x}
                    cy={nd.y}
                    r={r}
                    fill={fill}
                    fillOpacity={nd.isOrphan ? 0.35 : 0.85}
                    stroke={isSelected ? '#ffffff' : fill}
                    strokeWidth={isSelected ? 2.6 : 1.4}
                    strokeDasharray={nd.isOrphan ? '3 2' : undefined}
                  />
                  <text
                    x={nd.x}
                    y={nd.y + r + 12}
                    textAnchor="middle"
                    fontSize="10"
                    fill="currentColor"
                    style={{ pointerEvents: 'none', userSelect: 'none' }}
                  >
                    {nd.title.length > 20 ? `${nd.title.slice(0, 19)}…` : nd.title}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {selectedNode && (
        <div className="list-group" style={{ marginTop: 10, padding: 12 }}>
          <div className="flex items-center justify-between gap-8">
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{selectedNode.title}</div>
              <div className="settings-tip" style={{ margin: '2px 0 0' }}>
                {selectedNode.folderName} · {selectedNode.outDegree} outgoing · {selectedNode.inDegree} backlinks
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleOpenSelected}>
              <ExternalLink size={14} /> Open Note
            </button>
          </div>
        </div>
      )}

      {graph.unresolved.length > 0 && (
        <div className="list-group" style={{ marginTop: 10, padding: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
            Uncreated [[Wiki-Links]] ({graph.unresolved.length})
          </div>
          <div className="flex gap-6" style={{ flexWrap: 'wrap' }}>
            {graph.unresolved.slice(0, 12).map((u, idx) => (
              <span key={idx} className="tag-pill">
                [[{u.targetTitle}]]
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
