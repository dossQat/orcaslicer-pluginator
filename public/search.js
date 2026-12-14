// Fuzzy, ranked search over the plugin catalogue. No dependencies, so the browser and the tests
// (node --test) load the same file.
//
// Every query term has to match somewhere in a plugin. A term matches a field, best first, as:
//   a whole word        "spool"    -> "Spool Presets"
//   the start of a word "spool"    -> "Spoolman"
//   part of a word      "slicer"   -> "OrcaSlicer"
//   a near miss         "suport"   -> "Support"      (one typo from 5 letters, two from 8;
//                                                     from 4 letters in names and repositories)
//   scattered letters   "ffconv"   -> "FF-3MF Converter" (names and repositories only)
// The field decides how much a match is worth, so a hit in the name outranks one in the description.

const FIELDS = [
  { key: 'name', weight: 10, loose: true },
  { key: 'id', weight: 8, loose: true },
  { key: 'repo', weight: 6, loose: true },
  { key: 'owner', weight: 4, loose: false },
  { key: 'categories', weight: 3, loose: false },
  { key: 'summary', weight: 3, loose: false },
  { key: 'description', weight: 1, loose: false },
];

const WHOLE = 1, PREFIX = 0.9, INSIDE = 0.75, TYPO = 0.55, TYPO_PREFIX = 0.45, SCATTERED = 0.3;

/** Lower-cases and strips accents, so "Señor" matches "senor". */
export function normalize(value) {
  return String(value ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

// Letters and digits of any script make up words, so non-Latin names stay searchable.
const wordsOf = (text) => normalize(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Query -> terms. Punctuation separates terms the same way it separates words in the catalogue.
 * A query made of punctuation only keeps its text as one term, which then matches nothing,
 * instead of counting as "no search" and showing everything.
 */
export function parseQuery(query) {
  const terms = wordsOf(query);
  const rest = normalize(query).trim();
  return terms.length || !rest ? terms : [rest];
}

/**
 * Edit distance (insert, delete, substitute, swap neighbours) between two strings, or `max + 1`
 * as soon as it is known to exceed `max`.
 */
export function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

const sameId = (id) => id;
// Short terms are a typo away from too many unrelated words, so prose fields need a longer one.
const typosAllowed = (term, loose) => (term.length >= 8 ? 2 : term.length >= (loose ? 4 : 5) ? 1 : 0);

function isScattered(term, word) {
  if (term.length < 3 || word.length > term.length * 4) return false;
  let i = 0;
  for (const ch of word) if (ch === term[i] && ++i === term.length) return true;
  return false;
}

// How well one term matches one indexed field, 0 (not at all) to 1 (a whole word).
function matchField(term, field, loose) {
  if (field.wordSet.has(term)) return WHOLE;
  if (field.words.some((w) => w.startsWith(term))) return PREFIX;
  // Across word boundaries only in names and repositories ("orcaslicer" -> "Orca Slicer"); in
  // prose that would match "thea" against "the apple".
  if (loose ? field.joined.includes(term) : field.words.some((w) => w.includes(term))) return INSIDE;

  const max = typosAllowed(term, loose);
  let best = 0;
  if (max) {
    for (const w of field.words) {
      if (w.length < term.length - max) continue;
      if (w.length <= term.length + max && editDistance(term, w, max) <= max) return TYPO;
      // Still typing: compare against the start of a longer word.
      if (!best && w.length > term.length && editDistance(term, w.slice(0, term.length), max) <= max) best = TYPO_PREFIX;
    }
  }
  if (!best && loose && isScattered(term, field.joined)) best = SCATTERED;
  return best;
}

// Indexes are kept per category-name lookup, because the same plugin reads differently under another one.
const indexCaches = new WeakMap();

function indexOf(plugin, categoryName) {
  let indexCache = indexCaches.get(categoryName);
  if (!indexCache) indexCaches.set(categoryName, (indexCache = new WeakMap()));
  let index = indexCache.get(plugin);
  if (index) return index;
  const text = {
    name: plugin.name,
    id: plugin.id,
    repo: plugin.repo,
    owner: plugin.owner,
    categories: (plugin.categories || []).map(categoryName).join(' '),
    summary: plugin.summary,
    description: plugin.description,
  };
  index = FIELDS.map((f) => {
    const all = wordsOf(text[f.key]);
    const wordSet = new Set(all);
    // `joined` drops the separators, so "spoolman" finds "Spool-Man" and "orcaslicer" finds "Orca Slicer".
    return { ...f, words: [...wordSet], wordSet, joined: all.join('') };
  });
  indexCache.set(plugin, index);
  return index;
}

/**
 * Relevance of a plugin for the given terms. 0 means at least one term matched nothing.
 * @param {object} plugin catalogue entry
 * @param {string[]} terms from parseQuery()
 * @param {(id: string) => string} [categoryName] category id -> display name
 * @returns {number}
 */
export function scorePlugin(plugin, terms, categoryName = sameId) {
  if (!terms.length) return 0;
  const index = indexOf(plugin, categoryName);
  let total = 0;
  for (const term of terms) {
    let best = 0;
    for (const field of index) {
      const s = field.weight * matchField(term, field, field.loose);
      if (s > best) best = s;
    }
    if (!best) return 0;
    total += best;
  }
  // The whole query appearing in the name, in order, is the strongest signal there is.
  const phrase = terms.join('');
  const name = index[0];
  if (terms.length > 1 && name.joined.includes(phrase)) total += name.weight;
  if (name.joined === phrase) total += name.weight;
  return total;
}

/**
 * Plugins matching the query, best match first. An empty query returns the list untouched.
 * @template T
 * @param {T[]} plugins
 * @param {string} query
 * @param {(id: string) => string} [categoryName]
 * @returns {{ plugin: T, score: number }[]}
 */
export function searchPlugins(plugins, query, categoryName) {
  const terms = parseQuery(query);
  if (!terms.length) return plugins.map((plugin) => ({ plugin, score: 0 }));
  const out = [];
  for (const plugin of plugins) {
    const score = scorePlugin(plugin, terms, categoryName);
    if (score > 0) out.push({ plugin, score });
  }
  return out.sort((a, b) => b.score - a.score);
}
