/*
The new course "Learn QATT" (learn/, since 2026-12-15; the old course is at learn/v1/): what the overview (index.html) and the lessons (unit.html?u=N) share.
Four levels, the four orthographies of the Style Guide of qatt.org: Basic (qt1), Intermediate (qt2), Advanced (qt3), Classic (qatt, optional: a reference rather than a goal); since 2026-12-16 (before: three levels, qa1, qa2, qatt).
Every glyph and reading comes from js/parser.js and js/qatt-text.js, nothing is kept here.

  Course.LEVELS, Course.UNITS (all lessons in order: { n, i (number in its level), level, title, vi, about, aboutVi, sample }), Course.unit(n), Course.find(key, i), Course.href(u), Course.doneHref(L)
  Course.write(text, level)   Quốc Ngữ text -> QATT in the orthography of the level (1 to 4); other characters stay
  Course.shape(s, mark)       a shape alone (mark 1..6: with its marking stroke)
  Course.isDone(n), Course.done(n), Course.count(level)   the progress of this browser (localStorage.qattLearn3)
Needs parser.js and qatt-text.js.
*/
const Course = (() => {
  // a lesson: [title, vi, about, about vi, sample (a word, or [shape, mark])]
  const LEVELS = [
    { key: 'basic', level: 1, en: 'Basic', vi: 'Cơ bản', plain: true,
      about: 'Every sign on its own: a tone makes a word, a sign in front or behind modifies it.', aboutVi: 'Mỗi hình đứng riêng: dấu thanh tạo thành từ, hình đứng trước hoặc sau điều chỉnh từ đó.',
      units: [
        ['22 signs, 11 pairs', '22 hình, 11 cặp', 'Every sign is a syllable with a name: its initial and its rhyme in one.', 'Mỗi hình là một âm tiết có tên: phụ âm đầu và vần gộp làm một.', ['ng']],
        ['Tone makes the word', 'Thanh tạo thành từ', 'The tone mark makes the core of the word; the sign in front gives the beginning.', 'Dấu thanh tạo lõi của từ; hình đứng trước cho phần đầu.', 'ba'],
        ['A sign after: the final', 'Hình đứng sau: âm cuối', 'An optional sign after the tone mark adds the final.', 'Hình tùy chọn đứng sau dấu thanh thêm âm cuối.', 'cam'],
        ['Reading', 'Đọc', 'Words, sentences and a quiz.', 'Từ, câu và câu đố.', 'đọc']] },
    { key: 'intermediate', level: 2, en: 'Intermediate', vi: 'Trung cấp',
      about: 'Shorter: initial and rhyme side by side in one square, the final on top.', aboutVi: 'Gọn hơn: phụ âm đầu và vần cạnh nhau trong một ô, âm cuối ở trên.',
      units: [
        ['Side by side, on top', 'Cạnh nhau, ở trên', 'One square for the whole syllable.', 'Một ô cho cả âm tiết.', 'cam'],
        ['Reading', 'Đọc', 'Words, sentences and a quiz.', 'Từ, câu và câu đố.', 'đọc']] },
    { key: 'advanced', level: 3, en: 'Advanced', vi: 'Nâng cao',
      about: 'Shorter: the finals m and n inside the character.', aboutVi: 'Gọn hơn: âm cuối m và n nằm trong chữ.',
      units: [
        ['Chi: the finals m and n in the character', 'Chi: âm cuối m và n trong chữ', 'A marking stroke instead of a third syllable.', 'Một nét đánh dấu thay cho âm tiết thứ ba.', 'cam'],
        ['Reading', 'Đọc', 'Words, sentences and a quiz.', 'Từ, câu và câu đố.', 'năm']] },
    { key: 'classic', level: 4, en: 'Classic', vi: 'Cổ điển', optional: true,
      about: 'The whole Chi table, Hợp Thư and 8 tones: the writing nearest the source.', aboutVi: 'Cả bảng Chi, Hợp Thư và 8 thanh: cách viết gần bản gốc nhất.',
      units: [
        ['Chi for ng, nh, i, y, u, o', 'Chi cho ng, nh, i, y, u, o', 'Every final can be a Chi.', 'Mọi âm cuối đều có thể là Chi.', 'cao'],
        ['Finals p t c ch, 8 tones', 'Âm cuối p t c ch, 8 thanh', 'Two more tone marks make the stop.', 'Hai dấu thanh nữa tạo âm tắc.', 'mát'],
        ['Hợp Thư for ông ong ung uông', 'Hợp Thư cho ông ong ung uông', 'The shape of the consonant alone, with a stroke.', 'Chỉ hình của phụ âm, thêm một nét.', 'không'],
        ['Reading', 'Đọc', 'Words, sentences and a quiz.', 'Từ, câu và câu đố.', 'học']] }
  ];
  // every level has its own lessons, numbered from 1 (i); n counts through all of them (the key of the code of a lesson and of the progress)
  const UNITS = [];
  for (const L of LEVELS) L.units.forEach(([en, vi, about, aboutVi, sample], k) => UNITS.push({ n: UNITS.length + 1, i: k + 1, level: L, title: en, vi, about, aboutVi, sample }));
  const unit = n => UNITS[n - 1] || null;
  const level = key => LEVELS.find(L => L.key === key) || null;
  const lessonsOf = L => UNITS.filter(u => u.level === L);
  const find = (key, i) => UNITS.find(u => u.level.key === key && u.i === i) || null;
  const href = u => 'unit.html?l=' + u.level.key + '&n=' + u.i;
  const doneHref = L => 'done.html?l=' + L.key;
  // the table of the orthography of a level in the writer (editor.html?table=…)
  const TABLE = { basic: 'qt1', intermediate: 'qt2', advanced: 'qt3', classic: 'qatt' };

  // one parser per level: 1 Basic (qt1: every sign on its own), 2 Intermediate (qt2: pairs and a final on top), 3 Advanced (qt3: Intermediate with the Chi of m and n), 4 Classic (qatt, the table nearest the source)
  const P = { 1: new VietnameseParser('qt1'), 2: new VietnameseParser('qt2'), 3: new VietnameseParser('qt3'), 4: new VietnameseParser('qatt') };
  const code = (w, level) => { const r = P[level].parse(w); return r ? (r.qatt || r.hop || null) : null; };
  const syllable = (w, level) => { const c = code(w, level); return c ? QattText.syllable(c) : null; };
  const WORD = /[a-zA-ZàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵÀ-Ỹ]+/g;
  const write = (text, level) => text.normalize('NFC').replace(WORD, w => syllable(w, level) || w);
  const shape = (s, mark) => QattText.syllable((s === 'z' ? '_' : s) + (mark || '') + ',,,0');
  const sampleOf = u => Array.isArray(u.sample) ? shape(...u.sample) : write(u.sample, u.level.level);

  // progress: { <n>: true }
  const KEY = 'qattLearn3';   // 2026-12-16: new levels, new numbers: the progress starts again (before: qattLearn2)
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const isDone = n => !!load()[n];
  const done = n => { const p = load(); p[n] = true; try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {} };
  const count = L => UNITS.filter(u => u.level === L && isDone(u.n)).length;

  return { LEVELS, UNITS, unit, level, lessonsOf, find, href, doneHref, TABLE, P, code, syllable, write, shape, sampleOf, isDone, done, count };
})();
