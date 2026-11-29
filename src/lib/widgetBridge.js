/**
 * widgetBridge.js — Sync non-vault Next Class, Due Today, Unread Announcements & New Prof Files
 * counts to the Native Android Home Screen Widget (`BaiHomeWidgetProvider`).
 * Strictly excludes Hidden Vault & locked folder contents.
 */

export function buildWidgetSnapshot({
  nextClass = null,
  gecBadge = '',
  dueTodayCount = 0,
  unreadAnnCount = 0,
  newFilesCount = 0,
} = {}) {
  const title = nextClass?.subject
    ? String(nextClass.subject).trim().slice(0, 42)
    : 'No classes left today';
  const metaParts = [];
  if (nextClass?.startTime) {
    metaParts.push(
      nextClass.endTime ? `${nextClass.startTime}–${nextClass.endTime}` : nextClass.startTime
    );
  }
  if (nextClass?.room) {
    metaParts.push(String(nextClass.room).trim());
  }
  const meta = metaParts.join(' · ') || 'Open Notes by Bai to review notes';
  const updated = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return {
    nextClassTitle: title,
    nextClassMeta: meta.slice(0, 64),
    gecBadge: String(gecBadge || '').trim().slice(0, 24),
    dueTodayCount: Math.max(0, Number(dueTodayCount) || 0),
    unreadAnnCount: Math.max(0, Number(unreadAnnCount) || 0),
    newFilesCount: Math.max(0, Number(newFilesCount) || 0),
    updatedLabel: updated,
  };
}

export function pushWidgetSnapshot(input = {}) {
  try {
    if (typeof window === 'undefined' || !window.BaiNativeWidget?.updateWidgetData) return false;
    const payload = buildWidgetSnapshot(input);
    window.BaiNativeWidget.updateWidgetData(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
