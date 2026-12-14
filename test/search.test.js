import test from 'node:test';
import assert from 'node:assert/strict';
import { editDistance, parseQuery, scorePlugin, searchPlugins } from '../public/search.js';

const plugin = (id, name, extra = {}) => ({
  id, name, owner: 'someone', repo: id, summary: '', description: '', categories: [], ...extra,
});

const CATALOGUE = [
  plugin('support-fins', 'Support Fins', { summary: 'Adds breakaway fins to sliced layer polygons' }),
  plugin('orcaslicer-mcp', 'OrcaSlicer MCP', { summary: 'Connects stock OrcaSlicer to an AI assistant' }),
  plugin('ff-3mf-converter', 'FF-3MF Converter', { summary: 'Converts OrcaSlicer projects for Flash Studio' }),
  plugin('pipspool', 'PipSpool', { summary: 'Synchronizes Spoolman spools with filament presets' }),
  plugin('spoolio', 'Spoolio', { summary: 'Filament inventory', description: 'Works with Spoolman.' }),
  plugin('q2-spool-presets', 'Q2 Spool Presets', { owner: 'qidi-fan', categories: ['filament'] }),
  plugin('cafe-timer', 'Café Timer', { summary: 'Counts down a print' }),
];

const names = (query, list = CATALOGUE) => searchPlugins(list, query).map((r) => r.plugin.name);

test('an empty query keeps the list and its order', () => {
  assert.deepEqual(names(''), CATALOGUE.map((p) => p.name));
  assert.deepEqual(names('   '), CATALOGUE.map((p) => p.name));
});

test('plain substring search still works', () => {
  assert.deepEqual(names('converter'), ['FF-3MF Converter']);
  assert.ok(names('spoolman').includes('PipSpool'));
});

test('a typo still finds the plugin', () => {
  assert.equal(names('suport fin')[0], 'Support Fins');
  assert.equal(names('convertor')[0], 'FF-3MF Converter');
  assert.equal(names('spolman')[0], 'PipSpool');
});

test('swapped letters count as one typo', () => {
  assert.equal(editDistance('supprot', 'support', 1), 1);
  assert.equal(names('supprot')[0], 'Support Fins');
});

test('short terms are not typo-matched', () => {
  assert.deepEqual(names('fan'), ['Q2 Spool Presets']); // owner "qidi-fan", not "Fins"
});

test('prose needs a longer term than a name before a typo counts', () => {
  const list = [plugin('a', 'Alpha', { description: 'Runs a test on text' }), plugin('mesh-tool', 'Mesh Tool')];
  assert.deepEqual(names('tesx', list), []); // 4 letters, only near words in a description
  assert.deepEqual(names('mesg', list), ['Mesh Tool']); // 4 letters, near a word in the name
  assert.deepEqual(names('texts', list), ['Alpha']); // 5 letters reach the description
});

test('a term does not match across two words of prose', () => {
  const list = [plugin('a', 'Alpha', { summary: 'the apple pie' })];
  assert.deepEqual(names('thea', list), []);
  assert.deepEqual(names('appl', list), ['Alpha']);
});

test('non-Latin names and queries work', () => {
  const list = [plugin('zh', '中文切片'), plugin('ru', 'Калибровка'), plugin('dk', 'Søren Tool')];
  assert.deepEqual(names('中文', list), ['中文切片']);
  assert.deepEqual(names('калибровка', list), ['Калибровка']);
  assert.deepEqual(names('søren', list), ['Søren Tool']);
});

test('a query of punctuation only matches nothing instead of everything', () => {
  assert.deepEqual(parseQuery('++'), ['++']);
  assert.deepEqual(names('++'), []);
  assert.deepEqual(parseQuery('  '), []);
});

test('a partly typed word matches', () => {
  assert.equal(names('conv')[0], 'FF-3MF Converter');
  assert.equal(names('suppor')[0], 'Support Fins');
});

test('separators and spacing do not matter', () => {
  assert.equal(names('orca slicer mcp')[0], 'OrcaSlicer MCP');
  assert.equal(names('pip spool')[0], 'PipSpool');
  assert.equal(names('ff3mf')[0], 'FF-3MF Converter');
  assert.equal(names('q2-spool')[0], 'Q2 Spool Presets');
});

test('scattered letters match names', () => {
  assert.equal(names('ffconv')[0], 'FF-3MF Converter');
});

test('accents are ignored', () => {
  assert.deepEqual(names('cafe'), ['Café Timer']);
});

test('every term has to match', () => {
  assert.deepEqual(names('support zebra'), []);
  assert.deepEqual(names('zzzzqq'), []);
});

test('a name hit outranks a summary or description hit', () => {
  const list = [plugin('a', 'Alpha', { summary: 'Tracks every spool' }), plugin('b', 'Spoolio')];
  assert.deepEqual(names('spool', list), ['Spoolio', 'Alpha']); // prefix in a name beats a whole word in a summary
  assert.equal(names('spool')[0], 'Q2 Spool Presets'); // whole word in the name
  const order = names('spoolman');
  assert.ok(order.indexOf('PipSpool') < order.indexOf('Spoolio')); // summary beats description
});

test('an exact name beats a longer name containing it', () => {
  const list = [plugin('spool-sync-pro', 'Spool Sync Pro'), plugin('spool-sync', 'Spool Sync')];
  assert.equal(names('spool sync', list)[0], 'Spool Sync');
});

test('categories are searched by display name', () => {
  const hits = searchPlugins(CATALOGUE, 'materials', (id) => (id === 'filament' ? 'Materials' : id));
  assert.deepEqual(hits.map((r) => r.plugin.name), ['Q2 Spool Presets']);
});

test('parseQuery splits on punctuation and scorePlugin returns 0 without terms', () => {
  assert.deepEqual(parseQuery('  Orca-Slicer, MCP '), ['orca', 'slicer', 'mcp']);
  assert.equal(scorePlugin(CATALOGUE[0], []), 0);
});

test('editDistance stops early past the limit', () => {
  assert.equal(editDistance('kitten', 'sitting', 2), 3);
  assert.equal(editDistance('abc', 'abcdefgh', 1), 2);
  assert.equal(editDistance('same', 'same', 1), 0);
});
