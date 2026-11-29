/**
 * Adaptive Multi-Source Scholarly & Expert Web Research Engine — works with ZERO extra API keys!
 *
 * Dynamically picks domain-matched CORS-friendly sources in parallel (6.5s timeout guard each):
 * - Wikipedia REST / Action API (encyclopedic overview)
 * - OpenAlex & CrossRef (peer-reviewed academic abstracts + citation counts)
 * - Europe PMC (psychology, health, medicine, neuroscience, biology PubMed abstracts)
 * - StackExchange Expert Q&A (stackoverflow, psychology, physics, philosophy, english)
 * - Wikibooks & MDN Web Docs (textbooks, tutorials, web/CS documentation)
 * - DuckDuckGo Instant Answers (web entity/concept summaries)
 * - Tavily Web Search (automatically layered on if user configures a free Tavily key)
 */
import { aiText, webSearch, createAbortController } from './aiCore';
import { getTavilyKey } from './aiConfig';
import { buildFallbackSearchQuery } from './localRag';
import { parseJsonObject } from '../../shared/aiParsers.js';

const RESEARCH_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were',
  'what', 'why', 'how', 'when', 'where', 'who', 'which', 'about', 'can', 'does', 'could',
  'would', 'should', 'explain', 'meaning', 'might', 'some',
]);

function stripHtmlTags(str = '') {
  return String(str || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Classify a question/note context into a domain + matching StackExchange community site. */
export function classifyResearchDomain(question = '', subject = '', noteTitle = '') {
  const hay = `${subject} ${noteTitle} ${question}`.toLowerCase();
  if (
    /\b(?:code|coding|program\w*|javascript|typescript|python|java|c\+\+|sql|http|https|tcp|udp|ip|ipv4|ipv6|cidr|subnet\w*|osi|network\w*|algorithm\w*|linux|git|react|html|css|database\w*|api|cyber\w*|encrypt\w*|router\w*|vlan|server\w*)\b/i.test(
      hay
    )
  ) {
    return { domain: 'tech', stackSite: 'stackoverflow' };
  }
  if (
    /\b(?:psycholog\w*|relationship|emotion\w*|behavio\w*|mental|brain|neuro\w*|medic\w*|disease|symptom|therapy|counsel\w*|biolog\w*|anatomy|cell|dna|pharma\w*|nutrition|cognit\w*|attachment|social dynamic|anxiety)\b/i.test(
      hay
    )
  ) {
    return { domain: 'health', stackSite: 'psychology' };
  }
  if (
    /\b(?:physics|quantum|thermo\w*|chem\w*|molecule|calculus|algebra|matrix|matrices|math\w*|statistic\w*|probab\w*|astronomy|geology|climate|circuit|kinetic|force|voltage)\b/i.test(
      hay
    )
  ) {
    return { domain: 'science', stackSite: 'physics' };
  }
  if (
    /\b(?:history|historical|philosoph\w*|ethic\w*|law|legal|politic\w*|econom\w*|sociolog\w*|cultur\w*|art|literature|language|grammar|religion|moral\w*)\b/i.test(
      hay
    )
  ) {
    return { domain: 'humanities', stackSite: 'philosophy' };
  }
  return { domain: 'general', stackSite: 'english' };
}

/** Score a candidate research source for relevance & substance so only high-signal hits surface. */
export function scoreResearchResult(item, queryText = '') {
  if (!item || !item.title || !item.content) return 0;
  const titleLower = String(item.title || '').toLowerCase();
  const contentLower = String(item.content || '').toLowerCase();
  const tokens = String(queryText || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !RESEARCH_STOP_WORDS.has(w));

  let score = 0;
  for (const tk of tokens) {
    if (titleLower.includes(tk)) score += 3;
    else if (contentLower.includes(tk)) score += 1.2;
  }
  if (contentLower.length >= 180) score += 1;
  if (Number.isFinite(item.citations) && item.citations >= 10) score += 0.8;
  if (/\bmay refer to\b|\bdisambiguation\b/i.test(`${titleLower} ${contentLower}`)) score -= 4;
  return Math.round(score * 10) / 10;
}

/** Reconstruct plain text abstract from OpenAlex inverted index format. */
export function reconstructAbstract(invertedIndex) {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const words = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 600) {
        words[pos] = word;
      }
    }
  }
  return words.filter(Boolean).join(' ').trim();
}

/** Search Wikipedia (origin=* enables CORS in browsers & Capacitor). */
export async function searchWikipedia(query, limit = 2, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(6500, signal);
  try {
    const searchUrl =
      'https://en.wikipedia.org/w/api.php?action=query&list=search&utf8=1&format=json&origin=*' +
      `&srlimit=${limit}&srsearch=${encodeURIComponent(q)}`;
    const res = await fetch(searchUrl, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const hits = data?.query?.search || [];

    const results = await Promise.all(
      hits.slice(0, limit).map(async hit => {
        const title = hit.title || '';
        const cleanSnippet = stripHtmlTags(hit.snippet || '');
        const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
        try {
          const sumRes = await fetch(
            `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
            { signal: ctrl.signal }
          );
          if (sumRes.ok) {
            const sum = await sumRes.json();
            return {
              title: sum.title || title,
              url: sum.content_urls?.desktop?.page || pageUrl,
              content: (sum.extract || cleanSnippet).slice(0, 680),
              kind: 'wiki',
            };
          }
        } catch {
          // fallback to search snippet
        }
        return {
          title,
          url: pageUrl,
          content: cleanSnippet.slice(0, 520),
          kind: 'wiki',
        };
      })
    );

    return results.filter(r => r && r.content);
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/** Search OpenAlex peer-reviewed academic papers (100% free, no API key, CORS-enabled). */
export async function searchOpenAlex(query, limit = 3, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(6500, signal);
  try {
    const url =
      'https://api.openalex.org/works' +
      `?search=${encodeURIComponent(q)}` +
      `&per-page=${limit}` +
      '&sort=relevance_score:desc' +
      '&select=id,display_name,publication_year,doi,primary_location,abstract_inverted_index,cited_by_count';
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const works = data?.results || [];

    return works
      .map(w => {
        const abstract = reconstructAbstract(w.abstract_inverted_index);
        const landing =
          w.primary_location?.landing_page_url ||
          (w.doi ? w.doi : '') ||
          w.id ||
          '';
        const title = w.display_name || '';
        if (!title) return null;
        const meta = [
          w.publication_year ? `(${w.publication_year})` : '',
          Number.isFinite(w.cited_by_count) ? `${w.cited_by_count} citations` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return {
          title,
          url: landing,
          content: abstract
            ? `${meta ? meta + ' — ' : ''}${abstract.slice(0, 600)}`
            : `${title}${meta ? ' ' + meta : ''}`,
          kind: 'paper',
          year: w.publication_year || null,
          citations: Number.isFinite(w.cited_by_count) ? w.cited_by_count : null,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/** Search Europe PMC (free PubMed/biomedical/psychology/neuroscience literature with abstracts). */
export async function searchEuropePmc(query, limit = 3, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(6500, signal);
  try {
    const url =
      'https://www.ebi.ac.uk/europepmc/webservices/rest/search' +
      `?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=${limit}`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const list = data?.resultList?.result || [];
    return list
      .map(r => {
        const title = stripHtmlTags(r.title || '');
        const abs = stripHtmlTags(r.abstractText || '');
        if (!title || !abs) return null;
        const link = r.doi
          ? `https://doi.org/${r.doi}`
          : r.pmid
            ? `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`
            : `https://europepmc.org/article/MED/${r.id || ''}`;
        return {
          title,
          url: link,
          content: `${r.pubYear ? `(${r.pubYear}) — ` : ''}${abs.slice(0, 600)}`,
          kind: 'paper',
          year: Number(r.pubYear) || null,
          citations: Number.isFinite(Number(r.citedByCount)) ? Number(r.citedByCount) : null,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/** Search StackExchange Q&A communities (stackoverflow, psychology, physics, philosophy, english). */
export async function searchStackExchange(query, site = 'stackoverflow', limit = 3, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(6500, signal);
  try {
    const baseUrl =
      'https://api.stackexchange.com/2.3/search/advanced' +
      `?order=desc&sort=relevance&site=${encodeURIComponent(site)}&pagesize=${limit}&q=${encodeURIComponent(q)}`;
    let res = await fetch(`${baseUrl}&accepted=True`, { signal: ctrl.signal });
    let data = res.ok ? await res.json() : null;
    if (!data?.items?.length) {
      res = await fetch(baseUrl, { signal: ctrl.signal });
      data = res.ok ? await res.json() : null;
    }
    const items = data?.items || [];
    return items
      .map(it => {
        const title = stripHtmlTags(it.title || '');
        if (!title || !it.link) return null;
        const tags = Array.isArray(it.tags) && it.tags.length ? `Topics: ${it.tags.slice(0, 4).join(', ')}. ` : '';
        return {
          title,
          url: it.link,
          content: `${site}.stackexchange.com · Score ${it.score ?? 0} · ${tags}${it.is_answered ? 'Answered expert Q&A discussion.' : 'Community Q&A discussion.'}`,
          kind: 'qa',
          citations: Number.isFinite(Number(it.score)) ? Number(it.score) : null,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/** Search CrossRef scholarly metadata & DOIs. */
export async function searchCrossRef(query, limit = 3, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(6500, signal);
  try {
    const url =
      'https://api.crossref.org/works' +
      `?query=${encodeURIComponent(q)}&rows=${limit}&sort=relevance` +
      '&select=DOI,title,abstract,published,is-referenced-by-count';
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const items = data?.message?.items || [];
    return items
      .map(w => {
        const rawTitle = Array.isArray(w.title) ? w.title[0] : w.title;
        const title = stripHtmlTags(rawTitle || '');
        const abs = stripHtmlTags(w.abstract || '');
        if (!title) return null;
        const year = w.published?.['date-parts']?.[0]?.[0] || null;
        const cites = Number.isFinite(w['is-referenced-by-count']) ? w['is-referenced-by-count'] : null;
        const meta = [year ? `(${year})` : '', cites != null ? `${cites} citations` : ''].filter(Boolean).join(' · ');
        return {
          title,
          url: w.DOI ? `https://doi.org/${w.DOI}` : '',
          content: abs ? `${meta ? meta + ' — ' : ''}${abs.slice(0, 580)}` : `${title} ${meta}`.trim(),
          kind: 'paper',
          year,
          citations: cites,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/** Search Wikibooks & optional MDN Web Docs. */
export async function searchMdnAndWikibooks(query, isTech = false, limit = 2, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(6500, signal);
  try {
    const jobs = [
      fetch(
        'https://en.wikibooks.org/w/api.php?action=query&list=search&utf8=1&format=json&origin=*' +
          `&srlimit=${limit}&srsearch=${encodeURIComponent(q)}`,
        { signal: ctrl.signal }
      )
        .then(r => (r.ok ? r.json() : null))
        .then(d =>
          (d?.query?.search || [])
            .map(h => ({
              title: h.title || '',
              url: `https://en.wikibooks.org/wiki/${encodeURIComponent(String(h.title || '').replace(/ /g, '_'))}`,
              content: stripHtmlTags(h.snippet || '').slice(0, 560),
              kind: 'book',
            }))
            .filter(x => x.title && x.content)
        )
        .catch(() => []),
    ];
    if (isTech) {
      jobs.push(
        fetch(`https://developer.mozilla.org/api/v1/search?q=${encodeURIComponent(q)}&locale=en-US`, {
          signal: ctrl.signal,
        })
          .then(r => (r.ok ? r.json() : null))
          .then(d =>
            (d?.documents || [])
              .slice(0, limit)
              .map(doc => ({
                title: doc.title || '',
                url: doc.mdn_url ? `https://developer.mozilla.org${doc.mdn_url}` : 'https://developer.mozilla.org',
                content: String(doc.summary || '').slice(0, 560),
                kind: 'docs',
              }))
              .filter(x => x.title && x.content)
          )
          .catch(() => [])
      );
    }
    const res = await Promise.all(jobs);
    return res.flat();
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/** Search DuckDuckGo Instant Answer API (free web entity/concept overview). */
export async function searchDuckDuckGoInstant(query, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(6000, signal);
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const d = await res.json();
    const out = [];
    if (d?.AbstractText && d?.AbstractURL) {
      out.push({
        title: d.Heading || q,
        url: d.AbstractURL,
        content: String(d.AbstractText).slice(0, 620),
        kind: 'web',
      });
    }
    for (const rel of (d?.RelatedTopics || []).slice(0, 2)) {
      if (rel?.Text && rel?.FirstURL) {
        out.push({
          title: rel.Text.split(' - ')[0].slice(0, 80),
          url: rel.FirstURL,
          content: String(rel.Text).slice(0, 500),
          kind: 'web',
        });
      }
    }
    return out;
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/**
 * Plan 2-3 targeted search queries + detect topic domain with fast timeout & local fallback.
 */
export async function planResearchQueries({
  question,
  noteTitle = '',
  subject = '',
  noteExcerpt = '',
  signal = null,
}) {
  const fallback = buildFallbackSearchQuery(question, noteTitle, subject);
  const localClass = classifyResearchDomain(question, subject, noteTitle);
  try {
    const raw = await aiText({
      system:
        'Turn the student question + note topic into 2 or 3 crisp search queries (3-7 words each) and classify domain ("tech" | "health" | "science" | "humanities" | "general"). Output ONLY JSON: {"domain":"general","queries":["query 1","query 2"]}.',
      user: `Subject: ${subject || 'General'}\nNote title: ${noteTitle || 'Untitled'}\nNote excerpt: ${String(noteExcerpt || '').slice(0, 500)}\nStudent question: ${question}`,
      maxTokens: 200,
      timeoutMs: 12000,
      task: 'fast',
      signal,
    });
    const parsed = parseJsonObject(raw);
    const list = Array.isArray(parsed?.queries)
      ? parsed.queries
          .map(q => String(q || '').trim())
          .filter(q => q.length >= 3)
          .slice(0, 3)
      : [];
    const domain = ['tech', 'health', 'science', 'humanities', 'general'].includes(parsed?.domain)
      ? parsed.domain
      : localClass.domain;
    return { queries: list.length > 0 ? list : [fallback], domain };
  } catch (err) {
    if (err?.isCancelled) throw err;
    return { queries: [fallback], domain: localClass.domain };
  }
}

/**
 * Run adaptive multi-source research across domain-matched encyclopedias, papers, expert Q&A, docs, and web.
 * Deduplicates, scores by relevance, preserves diversity, and returns up to 10 high-signal sources.
 */
export async function runMultiSourceResearch({
  question,
  noteTitle = '',
  subject = '',
  noteExcerpt = '',
  signal = null,
  onStatus = null,
}) {
  onStatus?.('Planning research queries…');
  const planned = await planResearchQueries({
    question,
    noteTitle,
    subject,
    noteExcerpt,
    signal,
  });

  const queries = Array.isArray(planned) ? planned : planned.queries;
  const localClass = classifyResearchDomain(question, subject, noteTitle);
  const domain = Array.isArray(planned) ? localClass.domain : planned.domain || localClass.domain;
  const stackSite =
    domain === 'tech'
      ? 'stackoverflow'
      : domain === 'health'
        ? 'psychology'
        : domain === 'science'
          ? 'physics'
          : domain === 'humanities'
            ? 'philosophy'
            : localClass.stackSite;

  const q1 = queries[0] || buildFallbackSearchQuery(question, noteTitle, subject);
  const q2 = queries[1] || q1;
  const tavilyKey = getTavilyKey();

  onStatus?.('Searching adaptive multi-source references…');

  const tasks = [
    searchWikipedia(q1, 2, signal),
    searchDuckDuckGoInstant(q1, signal),
  ];

  if (domain === 'health') {
    tasks.push(
      searchEuropePmc(q1, 3, signal),
      searchOpenAlex(q2, 3, signal),
      searchStackExchange(q1, 'psychology', 2, signal)
    );
  } else if (domain === 'tech') {
    tasks.push(
      searchMdnAndWikibooks(q1, true, 2, signal),
      searchStackExchange(q1, 'stackoverflow', 3, signal),
      searchOpenAlex(q2, 2, signal)
    );
  } else if (domain === 'science') {
    tasks.push(
      searchOpenAlex(q1, 3, signal),
      searchCrossRef(q2, 2, signal),
      searchMdnAndWikibooks(q1, false, 2, signal),
      searchStackExchange(q1, 'physics', 2, signal)
    );
  } else if (domain === 'humanities') {
    tasks.push(
      searchCrossRef(q1, 3, signal),
      searchOpenAlex(q2, 2, signal),
      searchStackExchange(q1, stackSite, 2, signal),
      searchMdnAndWikibooks(q2, false, 2, signal)
    );
  } else {
    tasks.push(
      searchOpenAlex(q2, 3, signal),
      searchCrossRef(q1, 2, signal),
      searchMdnAndWikibooks(q1, false, 2, signal),
      searchStackExchange(q1, stackSite, 2, signal)
    );
  }

  if (queries[2]) {
    tasks.push(searchWikipedia(queries[2], 1, signal));
  }
  if (tavilyKey) {
    tasks.push(
      webSearch(q1, tavilyKey, 4, signal).catch(() => []),
      webSearch(q2, tavilyKey, 2, signal).catch(() => [])
    );
  }

  const settled = await Promise.allSettled(tasks);
  const rawResults = settled
    .filter(s => s.status === 'fulfilled' && Array.isArray(s.value))
    .flatMap(s => s.value);

  const queryCorpus = `${question} ${queries.join(' ')}`;
  const seen = new Set();
  const scored = [];
  for (const r of rawResults) {
    if (!r || !r.title) continue;
    const key = (r.url || r.title).toLowerCase().replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    const rel = scoreResearchResult(r, queryCorpus);
    if (rel < -1) continue;
    scored.push({ ...r, _score: rel });
  }

  scored.sort((a, b) => b._score - a._score);

  // Preserve diversity (at most 3 from the same kind unless we still have room)
  const sources = [];
  const kindCounts = {};
  const deferred = [];
  for (const r of scored) {
    const k = r.kind || 'web';
    if ((kindCounts[k] || 0) < 3) {
      kindCounts[k] = (kindCounts[k] || 0) + 1;
      sources.push(r);
      if (sources.length >= 10) break;
    } else {
      deferred.push(r);
    }
  }
  while (sources.length < 10 && deferred.length > 0) {
    sources.push(deferred.shift());
  }

  return {
    queries,
    domain,
    sources: sources.map((r, idx) => ({
      index: idx + 1,
      title: r.title,
      url: r.url || '',
      content: String(r.content || '').slice(0, 680),
      kind: r.kind || 'web',
      year: r.year || null,
      citations: r.citations ?? null,
    })),
  };
}
