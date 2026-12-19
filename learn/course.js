/*
The new course "Learn QATT" (learn/, since 2026-12-15; the old course is at learn/v1/): what the overview (index.html) and the lessons (unit.html?u=N) share.
Three levels (2026-12-18, Intermediate left out): Basic (qt1), Advanced (qt2; until 2026-12-18 qt3), Classic (qatt, optional: a reference rather than a goal); before: four levels (qt2 Intermediate), before 2026-12-16 three (qa1, qa2, qatt).
Every glyph and reading comes from js/parser.js and js/qatt-text.js, nothing is kept here.

  Course.LEVELS, Course.UNITS (all lessons in order: { n, i (number in its level), level, title, vi, about, aboutVi, sample }), Course.unit(n), Course.find(key, i), Course.href(u), Course.doneHref(L)
  Course.write(text, level)   Quốc Ngữ text -> QATT in the orthography of the level (1 to 4); other characters stay
  Course.shape(s, mark)       a shape alone (mark 1..6: with its marking stroke)
  Course.isDone(n), Course.done(n), Course.count(level)   the progress of this browser (localStorage.qattLearn9)
Needs parser.js and qatt-text.js.
*/
const Course = (() => {
  // a lesson: [title, vi, about, about vi, sample (a word, or [shape, mark])]
  const LEVELS = [
    { key: 'basic', level: 1, en: 'Basic', vi: 'Cơ bản', pic: 'intermediate',
      about: 'Every sign is a word; a sign in front or on top changes it, a tone mark gives the tone.', aboutVi: 'Mỗi con chữ là một từ; con chữ đứng trước hoặc ở trên thay đổi từ đó, dấu thanh cho thanh điệu.',
      units: [
        ['22 signs, 11 pairs', '22 con chữ, 11 cặp', 'Every sign is a syllable with a name: its initial and its rhyme in one.', 'Mỗi con chữ là một âm tiết có tên: phụ âm đầu và vần gộp làm một.', ['ng']],
        ['Two signs, one word', 'Hai con chữ, một từ', 'A sign alone is a word; two signs move together into one square.', 'Một con chữ là một từ; hai con chữ xích lại thành một ô.', 'ba'],
        ['A sign on top: the final', 'Con chữ ở trên: âm cuối', 'An optional sign on top adds the final.', 'Con chữ tùy chọn ở trên thêm âm cuối.', 'cao'],
        ['Tone marks', 'Dấu thanh', 'Five marks change the tone of a word; ngang has none.', 'Năm dấu làm đổi thanh của từ; thanh ngang không có dấu.', 'mà']] },
    { key: 'advanced', level: 3, en: 'Advanced', vi: 'Nâng cao',
      about: 'Shorter: the finals m and n inside the character.', aboutVi: 'Gọn hơn: âm cuối m và n nằm trong chữ.',
      units: [
        ['Chi: the final M', 'Chi: âm cuối M', 'A marking stroke instead of a sign on top.', 'Một nét đánh dấu thay cho con chữ ở trên.', 'cam'],
        ['Chi: the final N', 'Chi: âm cuối N', 'The same for n, mostly at the bottom.', 'Tương tự cho n, phần lớn ở dưới.', 'tin']] },
    { key: 'classic', level: 4, en: 'Classic', vi: 'Cổ điển', optional: true,
      about: 'The whole Chi table, Hợp Thư and 8 tones: the writing nearest the source.', aboutVi: 'Cả bảng Chi, Hợp Thư và 8 thanh: cách viết gần bản gốc nhất.',
      units: [
        ['Chi: the finals NG and NH', 'Chi: âm cuối NG và NH', 'One marking stroke; the sign decides between ng and nh.', 'Một nét đánh dấu; con chữ quyết định là ng hay nh.', 'bang'],
        ['Chi: the final U/O', 'Chi: âm cuối U/O', 'The marking stroke for u and o.', 'Nét đánh dấu cho u và o.', 'cao'],
        ['Chi: the final I/Y', 'Chi: âm cuối I/Y', 'The marking stroke for i and y.', 'Nét đánh dấu cho i và y.', 'tai'],
        ['Finals p t c ch, 8 tones', 'Âm cuối p t c ch, 8 thanh', 'Two more tone marks make the stop.', 'Hai dấu thanh nữa tạo âm tắc.', 'mát'],
        ['Hợp Thư for ông ong ung uông', 'Hợp Thư cho ông ong ung uông', 'The shape of the consonant alone, with a stroke.', 'Chỉ con chữ của phụ âm, thêm một nét.', 'không'],
        ['Reading', 'Đọc', 'Words, sentences and a quiz.', 'Từ, câu và câu đố.', 'học']] }
  ];
  // every level has its own lessons, numbered from 1 (i); n counts through all of them (the key of the code of a lesson and of the progress)
  const UNITS = [];
  for (const L of LEVELS) L.units.forEach(([en, vi, about, aboutVi, sample], k) => UNITS.push({ n: UNITS.length + 1, i: k + 1, level: L, title: en, vi, about, aboutVi, sample }));
  const unit = n => UNITS[n - 1] || null;
  const level = key => LEVELS.find(L => L.key === key) || null;
  const byLevel = n => LEVELS.find(L => L.level === n) || null;
  const pic = L => 'img/' + (L.pic || L.key) + '.webp';
  const lessonsOf = L => UNITS.filter(u => u.level === L);
  const find = (key, i) => UNITS.find(u => u.level.key === key && u.i === i) || null;
  const href = u => 'unit.html?l=' + u.level.key + '&n=' + u.i;
  const doneHref = L => 'done.html?l=' + L.key;
  // the table of the orthography of a level in the writer (editor.html?table=…)
  const TABLE = { basic: 'qt1', advanced: 'qt2', classic: 'qatt' };

  // one parser per level number: 1 Basic (qt1), 2 the stack alone (an inner table: what Advanced writes but for the Chi of m and n; not a level), 3 Advanced (qt2), 4 Classic (qatt)
  const P = { 1: new VietnameseParser('qt1'), 2: new VietnameseParser('stack'), 3: new VietnameseParser('qt2'), 4: new VietnameseParser('qatt') };
  const code = (w, level) => { const r = P[level].parse(w); return r ? (r.qatt || r.hop || null) : null; };
  const syllable = (w, level) => { const c = code(w, level); return c ? QattText.syllable(c) : null; };
  const WORD = /[a-zA-ZàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵÀ-Ỹ]+/g;
  const write = (text, level) => text.normalize('NFC').replace(WORD, w => syllable(w, level) || w);
  const shape = (s, mark) => QattText.syllable((s === 'z' ? '_' : s) + (mark || '') + ',,,0');
  const sampleOf = u => Array.isArray(u.sample) ? shape(...u.sample) : write(u.sample, u.level.level);

  // progress: { <n>: true }
  const KEY = 'qattLearn9';   // 2026-12-19: new lesson numbers: the progress starts again (before: qattLearn8, 7, 6, 5, 4, 3, 2)
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const isDone = n => !!load()[n];
  const done = n => { const p = load(); p[n] = true; try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {} };
  const count = L => UNITS.filter(u => u.level === L && isDone(u.n)).length;

  return { LEVELS, UNITS, unit, level, byLevel, pic, lessonsOf, find, href, doneHref, TABLE, P, code, syllable, write, shape, sampleOf, isDone, done, count };
})();
