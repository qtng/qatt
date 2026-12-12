/*
The new course "Learn QATT" (learn/v2/, a preview; it replaces learn/ when finished): what the overview (index.html) and the lessons (unit.html?u=N) share.
Three levels, named (the orthographies count the other way: Basic writes qatt.org III, Advanced II, Expert I, the style guide).
Every glyph and reading comes from js/parser.js and js/qatt-text.js, nothing is kept here.

  Course.LEVELS, Course.UNITS (all lessons in order: { n, i (number in its level), level, title, vi }), Course.unit(n), Course.find(key, i), Course.href(u), Course.doneHref(L)
  Course.write(text, level)   Quốc Ngữ text -> QATT in the orthography of the level (3, 2, 1); other characters stay
  Course.shape(s, mark)       a shape alone (mark 1..6: with its marking stroke)
  Course.isDone(n), Course.done(n), Course.count(level)   the progress of this browser (localStorage.qattLearn2)
Needs parser.js and qatt-text.js.
*/
const Course = (() => {
  const LEVELS = [
    { key: 'basic', level: 3, en: 'Basic', vi: 'Cơ bản', orth: 'III',
      units: [['22 shapes, 22 syllables', '22 hình, 22 âm tiết'], ['Two syllables, one character', 'Hai âm tiết, một chữ'], ['A third on top: the final', 'Âm tiết thứ ba ở trên: âm cuối'], ['6 tones', '6 thanh'], ['Reading: you write every word', 'Đọc: viết được mọi từ']] },
    { key: 'extended', level: 2, en: 'Advanced', vi: 'Nâng cao', orth: 'II',
      units: [['Chi: vowel and final m n ng nh in one character', 'Chi: nguyên âm và âm cuối m n ng nh trong một chữ'], ['Finals p t c ch, 8 tones', 'Âm cuối p t c ch, 8 thanh'], ['Reading', 'Đọc']] },
    { key: 'complete', level: 1, en: 'Expert', vi: 'Chuyên gia', orth: 'I',
      units: [['Chi for i y u o', 'Chi cho i y u o'], ['Hợp Thư for ông ong ung uông', 'Hợp Thư cho ông ong ung uông'], ['Reading', 'Đọc']] }
  ];
  // every level has its own lessons, numbered from 1 (i); n counts through all of them (the key of the code of a lesson and of the progress)
  const UNITS = [];
  for (const L of LEVELS) L.units.forEach(([en, vi], k) => UNITS.push({ n: UNITS.length + 1, i: k + 1, level: L, title: en, vi }));
  const unit = n => UNITS[n - 1] || null;
  const level = key => LEVELS.find(L => L.key === key) || null;
  const lessonsOf = L => UNITS.filter(u => u.level === L);
  const find = (key, i) => UNITS.find(u => u.level.key === key && u.i === i) || null;
  const href = u => 'unit.html?l=' + u.level.key + '&n=' + u.i;
  const doneHref = L => 'done.html?l=' + L.key;
  // the table of the orthography of a level in the writer (editor.html?table=…)
  const TABLE = { basic: 'qa3', extended: 'qa2', complete: 'qatt' };

  // one parser per level. Advanced (qatt.org II) writes ông, ong, ung, uông (and ôc, oc, uc, uôc) as in Basic, not in Hợp Thư (the plan for II; parser.js qa2 still has Hợp Thư)
  const P = { 3: new VietnameseParser('qa3'), 2: new VietnameseParser('qa2'), 1: new VietnameseParser('qatt') };
  const code = (w, level) => {
    const r = P[level].parse(w);
    if (!r) return null;
    if (level === 2 && r.hop) return code(w, 3);
    return r.qatt || r.hop || null;
  };
  const syllable = (w, level) => { const c = code(w, level); return c ? QattText.syllable(c) : null; };
  const WORD = /[a-zA-ZàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵÀ-Ỹ]+/g;
  const write = (text, level) => text.normalize('NFC').replace(WORD, w => syllable(w, level) || w);
  const shape = (s, mark) => QattText.syllable((s === 'z' ? '_' : s) + (mark || '') + ',,,0');

  // progress: { <n>: true }
  const KEY = 'qattLearn2';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const isDone = n => !!load()[n];
  const done = n => { const p = load(); p[n] = true; try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {} };
  const count = L => UNITS.filter(u => u.level === L && isDone(u.n)).length;

  return { LEVELS, UNITS, unit, level, lessonsOf, find, href, doneHref, TABLE, P, code, syllable, write, shape, isDone, done, count };
})();
