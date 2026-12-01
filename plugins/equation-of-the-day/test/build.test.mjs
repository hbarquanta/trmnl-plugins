// Tests for the checks of scripts/build-equations.mjs, written from docs/specs/equation-of-the-day.md only
// (data pipeline step 2 "Checks" and the shuffle). Assumed exports: checkEntry(entry, {wikidata, wiki}),
// seededDays(list, seed). A failure is a throw, false, a non-empty array or {ok:false}.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEntry, seededDays } from '../../../scripts/build-equations.mjs';

// ---------- fixtures ----------
const QID = 'Q2397485'; // any QID string; the fixture data below is what counts
const FIELDS = ['classical mechanics', 'electromagnetism', 'quantum mechanics', 'chemistry', 'mathematics'];

function entry(overrides = {}) {
  return {
    qid: QID,
    name: "Newton's second law",
    field: 'classical mechanics',
    year: 1687,
    who: 'Isaac Newton',
    tex: '\\vec{F} = m \\vec{a}',
    symbols: [['F', 'net force'], ['m', 'mass'], ['a', 'acceleration']],
    hook: 'Force sets how fast motion changes.',
    plot: null,
    wiki: "Newton's laws of motion",
    ...overrides,
  };
}

// Remote data as the build script would fetch it. Several key spellings are given on purpose (the shape is
// not in the spec), all agreeing with entry().
function remote(overrides = {}) {
  const sitelink = "Newton's laws of motion";
  return {
    wikidata: {
      id: QID, qid: QID, label: "Newton's second law", P2534: '\\vec{F}=m\\vec{a}',
      sitelink, sitelinks: { enwiki: { title: sitelink } }, enwiki: sitelink,
      ...(overrides.wikidata || {}),
    },
    wiki: {
      title: sitelink, type: 'standard', extract: 'Newton\'s laws of motion are three physical laws. They describe motion.',
      ...(overrides.wiki || {}),
    },
  };
}

function check(e, r = remote()) {
  try {
    const res = checkEntry(e, r);
    if (res === false) return { failed: true };
    if (Array.isArray(res)) return { failed: res.length > 0, res };
    if (res && typeof res === 'object' && res.ok === false) return { failed: true, res };
    return { failed: false, res };
  } catch (err) {
    return { failed: true, err };
  }
}

// ---------- checkEntry ----------
test('checkEntry passes a good fixture', () => {
  const r = check(entry());
  assert.equal(r.failed, false, JSON.stringify(r.res ?? String(r.err)));
});

test('checkEntry fails on tex that KaTeX cannot parse', () => {
  assert.equal(check(entry({ tex: '\\frac{a}{' })).failed, true);
});

test('checkEntry fails on unknown TeX command', () => {
  assert.equal(check(entry({ tex: '\\nosuchcommand{x}' })).failed, true);
});

test('checkEntry fails when the sitelink differs from wiki', () => {
  const r = remote({
    wikidata: { sitelink: 'Something else', sitelinks: { enwiki: { title: 'Something else' } }, enwiki: 'Something else' },
  });
  assert.equal(check(entry(), r).failed, true);
});

test('checkEntry fails on a disambiguation page', () => {
  assert.equal(check(entry(), remote({ wiki: { type: 'disambiguation' } })).failed, true);
});

test('checkEntry fails when the hook is longer than 90 characters', () => {
  assert.equal(check(entry({ hook: 'h'.repeat(91) })).failed, true);
});

test('checkEntry fails when a symbol meaning is longer than 40 characters', () => {
  assert.equal(check(entry({ symbols: [['F', 'x'.repeat(41)], ['m', 'mass']] })).failed, true);
});

test('checkEntry fails with more than 5 symbols', () => {
  const symbols = ['a', 'b', 'c', 'd', 'e', 'f'].map((s) => [s, 'thing']);
  assert.equal(check(entry({ symbols })).failed, true);
});

// ---------- seededDays ----------
function list(n, fields = FIELDS) {
  return Array.from({ length: n }, (_, i) => entry({ qid: `Q${i + 1}`, name: `Eq ${i + 1}`, field: fields[i % fields.length] }));
}

test('seededDays gives 366 entries', () => {
  assert.equal(seededDays(list(150), 1).length, 366);
});

test('seededDays gives 366 entries for a short list too (cycling)', () => {
  assert.equal(seededDays(list(7), 1).length, 366);
});

test('seededDays never puts the same field twice in a row', () => {
  const days = seededDays(list(150), 42);
  for (let i = 1; i < days.length; i++) {
    assert.notEqual(days[i].field, days[i - 1].field, `day ${i} and ${i + 1}`);
  }
});

test('seededDays is deterministic for one seed', () => {
  assert.deepEqual(seededDays(list(60), 7), seededDays(list(60), 7));
});

test('seededDays uses every entry of a 150-entry list', () => {
  const qids = new Set(seededDays(list(150), 3).map((d) => d.qid));
  assert.equal(qids.size, 150);
});
