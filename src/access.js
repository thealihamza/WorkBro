// Permission rules. Pure functions, so they are easy to test and audit.
// Levels: none < read < ask (every action needs your OK) < act (only sensitive actions need it)
const LEVELS = ['none', 'read', 'ask', 'act'];

// The most specific setting wins: tab, then workspace, then whole environment.
function levelFor(agent, { wsId, tabId } = {}) {
  const g = agent.grants || {};
  if (tabId && g.tabs && g.tabs[tabId]) return g.tabs[tabId];
  if (wsId && g.workspaces && g.workspaces[wsId]) return g.workspaces[wsId];
  return g.environment || 'none';
}

// kind: 'read' | 'act' | 'sensitive'
function decide(agent, kind, target) {
  const level = levelFor(agent, target);
  if (level === 'none') return 'deny';
  if (kind === 'read') return 'allow';
  if (level === 'read') return 'deny';
  if (kind === 'sensitive' || level === 'ask') return 'ask';
  return 'allow';
}

const SENSITIVE = /\b(send|post|publish|tweet|reply|share|submit|pay|buy|purchase|order|checkout|donate|transfer|delete|remove|discard|confirm|approve|accept|agree|authori[sz]e|allow|grant|invite|unsubscribe|subscribe|deactivate|sign ?out|log ?out|save changes|boost|launch)\b/i;

function clickKind(el) {
  if (SENSITIVE.test(el.label || '')) return 'sensitive';
  if (el.submits && !el.search) return 'sensitive';
  if (!el.label && el.tag !== 'a') return 'sensitive'; // unlabeled icon button: we can't tell what it does
  return 'act';
}

const safeUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };

module.exports = { LEVELS, levelFor, decide, clickKind, safeUrl };
