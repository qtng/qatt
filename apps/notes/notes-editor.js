/*
The editing logic of QATT notes (apps/notes/): QATT in a text area, independent of the editor of the website (js/qatt-writer.js), so the app can grow on its own.
Needs the global VietnameseParser (js/parser.js), QattText (js/qatt-text.js) and, for Telex, VietIme (ime.js).

  const ed = NotesEditor.editor(textarea, { parser, onChange })
    Telex is always on; a word becomes QATT characters at a space or any other character that is no letter (and at Enter); the cells stay whole (the cursor never sits
    inside one, Backspace and Delete remove a whole cell, joiners that join nothing go).
    onChange        called after a change the field did not report itself (a variant, Convert, a new decoding)
    ed.variants()   the three slots [neutral, tham, plain]: { id, view, en, vi, run() } or undefined (not possible at the cursor now)
    ed.candidates() the Chữ Nôm candidates of the Quốc Ngữ word before the cursor (those of the VietIme of the field, in its order): [{ glyph, reading, definition, run() }],
                    [] without a word; run() chooses through the VietIme, so the choice is counted and syllables chosen one after the other find the word of several syllables
    ed.nomReady     a promise, resolved when the dictionaries are loaded
    ed.setMode(m)   'telex' (the default: Telex, a word becomes QATT at a space), 'direct' (no Telex, no conversion; the letters come from ed.typeShape, digits 1–8 are tones)
                    or 'pa' (Telex, a word becomes PA, the phonetic script, at a space; js/pa-text.js; Convert reads and writes PA)
    ed.shapes       the 22 plain letters in the order of VietnameseParser.SHAPES
    ed.typeShape(k) direct input of the shape k (0–21) in the order of VietnameseParser.SHAPES (l first): see typeShape below
    ed.convert()    QATT characters with a reading become Quốc Ngữ, else every Quốc Ngữ word becomes QATT
    ed.setDecoding(name)  every cell is read with the old decoding and written with the new one
  NotesEditor.convertText(text, parser)  the same Convert for a string
*/
const NotesEditor = (() => {
  const NOT_LETTER = /[^\p{Script=Latin}\p{M}]/u, WORD_END = /[\p{Script=Latin}\p{M}]+$/u;   // Han characters are letters too, but no Quốc Ngữ
  const LETTER = c => c >= 0xF0000 && c <= 0xF0099, JOINER = 0xF009A, COMBINER = 0xF009B, NEUTRAL = 0xF009C;   // a cell is what the font draws as one square: a letter of the block, a joiner or combiner with another letter, and the tone marks after it
  const PA_J = 0xF00D0, PA_K = 0xF00D1, PA_ONSET = c => c >= 0xF00D2 && c <= 0xF00E8, PA_NUC = c => c >= 0xF00E9 && c <= 0xF00FE, PA_END = c => c >= 0xF00FF && c <= 0xF010E;   // the code points of PA (js/pa-text.js)
  const IS_LINK = s => /^[\u{F009A}\u{F009B}\u{F00D0}\u{F00D1}]$/u.test(s);   // a joiner or combiner (QATT or PA)
  const WINDOW = 64;
  // the cells of all scripts: QATT, and PA when js/pa-text.js is loaded
  // a CJK character that is annotated (the ruby control behind it and one syllable: a PA stem with its coda, or a QATT cell) is one unit like a cell
  const RUBY_OVER = 0xF00B0, RUBY_UNDER = 0xF00B1, RUBY_BASE = c => (c >= 0x2E80 && c <= 0xD7FF) || (c >= 0xF900 && c <= 0xFAFF) || (c >= 0x20000 && c <= 0x3FFFF);   // the annotation controls (shared by PA and QATT)
  const RUBY_BASE_RE = '[\\u{2E80}-\\u{D7FF}\\u{F900}-\\u{FAFF}\\u{20000}-\\u{3FFFF}]', RUBY_START = new RegExp('^' + RUBY_BASE_RE + '[\\u{F00B0}\\u{F00B1}]', 'u');
  const rubyUnit = () => RUBY_BASE_RE + '[\\u{F00B0}\\u{F00B1}](?:' + (typeof PaText === 'undefined' ? '' : PaText.CELL.source + '(?:[\\u{F00FF}-\\u{F0108}][\\u{F0109}-\\u{F010E}]?)?|') + QattText.CELL.source + ')';
  const cellAny = () => new RegExp(rubyUnit() + '|' + QattText.CELL.source + '|' + (typeof PaText === 'undefined' ? '' : PaText.CELL.source + '|') + '[\\u{F009A}-\\u{F00A3}]+|[\\u{F00D0}\\u{F00D1}]|[^]', 'gu');
  // direct input: the shapes in the order of VietnameseParser.SHAPES (l first) as the index of the shape in the block (U+F0000 + 7 * index; the order of js/qatt-text.js:
  // _ ng h g c l tr d n t th nh ch dz x kh s r m b v ph); the marked forms a button goes through; tone 1..8 -> offset of the tone mark (as TONES of js/qatt-text.js)
  const DIRECT_ORDER = [5, 0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
  const MARK_CYCLE = [0, 2, 3, 4, 5, 6, 1], DIRECT_TONES = [null, 160, 157, 158, 159, 161, 162, 163, 156];


  // The behaviour of QATT in a text field (every field of the editor of the app): the word before the cursor becomes QATT characters, the cells stay whole (the cursor does not
  // go inside one, Backspace and Delete remove a whole cell, joiners that join nothing go).
  //   o.parser     the VietnameseParser (decoding)
  //   o.on()       whether QATT is on now
  //   o.refresh()  called after every change
  //   o.converted() called when a word became QATT (the editor hides its Nôm candidates)
  //   o.script()   the script a word becomes at a space: 'qatt' (the default) or 'pa'
  //   o.enterScript() the script a word becomes at Enter (the other one: it is the first slot of the key bar), undefined = as o.script()
  //   o.convertOn  'any' (the default): a space, any other character that is no letter, and Enter convert the word before it; 'enter': Enter only; 'none': nothing
  //                (a string, or a function that gives one)
  function wire(typer, o) {
    const { parser } = o, converts = () => (typeof o.convertOn === 'function' ? o.convertOn() : o.convertOn) || 'any';
    // whether the PA syllable `text`, which comes at `start`, is an annotation: one syllable right behind a CJK character
    const annotates = (start, text) => {
      if (typeof PaText === 'undefined' || !new RegExp('^(?:' + PaText.SYL.source + ')$', 'u').test(text)) return false;
      const before = Array.from(typer.value.slice(Math.max(0, start - 2), start)).pop();
      return !!before && RUBY_BASE(before.codePointAt(0));
    };
    // the word that ends right before `end` becomes QATT characters (if there are any)
    const convertBefore = (end, script = o.script ? o.script() : 'qatt') => {
      const m = WORD_END.exec(typer.value.slice(0, end));
      const text = m && (script === 'pa' ? (typeof PaText !== 'undefined' && PaText.word(m[0], parser, { stacked: true })) : QattText.word(m[0], parser));
      if (!text) return false;
      const start = end - m[0].length, caret = typer.selectionStart;
      const lead = script === 'pa' && annotates(start, text) ? String.fromCodePoint(RUBY_OVER) : '';   // PA behind a CJK character: at once an annotation (Escape behind it makes it normal text again)
      typer.setRangeText(lead + text, start, end, 'end');
      const at = caret + lead.length + text.length - m[0].length;
      typer.setSelectionRange(at, at);
      return true;
    };

    // ----- keeping the cells whole -----
    // the cell that ends after the position ('before'), starts before it ('after') or contains it (no `which`): {start, end}
    const cellAt = (text, pos, which) => {
      const from = Math.max(0, pos - WINDOW), part = text.slice(from, pos + WINDOW);
      for (const m of part.matchAll(cellAny())) {
        const start = from + m.index, end = start + m[0].length;
        if (which === 'before' ? (start < pos && pos <= end) : which === 'after' ? (start <= pos && pos < end) : (start < pos && pos < end)) return { start, end };
      }
      return null;
    };
    // removes the joiners and combiners that join nothing: a joiner needs a letter that is still an onset before it and a letter after it, a combiner a letter on both sides
    const tidy = () => {
      const text = typer.value, caret = typer.selectionStart, end = typer.selectionEnd;
      const cps = Array.from(text, ch => ch.codePointAt(0));
      let out = '', open = false, prev = 0, i = 0, dropBeforeStart = 0, dropBeforeEnd = 0;
      cps.forEach((c, k) => {
        const next = cps[k + 1], len = c > 0xFFFF ? 2 : 1;
        let keep = true;
        if (LETTER(c)) open = prev !== JOINER && prev !== COMBINER;
        else if (c === JOINER) { keep = open && LETTER(next); open = false; }
        else if (c === COMBINER) { keep = LETTER(prev) && LETTER(next); open = false; }
        else if (c === RUBY_OVER || c === RUBY_UNDER) { keep = RUBY_BASE(prev) && (PA_ONSET(next) || LETTER(next)); open = false; }   // annotation over / under: a CJK character before it, a PA or QATT syllable after it
        else if (c === PA_J) { keep = PA_ONSET(prev) && PA_NUC(next); open = false; }   // PA: a joiner sits between an onset and a nucleus, a combiner between a stem and a coda or tone
        else if (c === PA_K) { keep = PA_NUC(prev) && PA_END(next); open = false; }
        else open = false;
        if (keep) { out += String.fromCodePoint(c); prev = c; }
        else { if (i < caret) dropBeforeStart += len; if (i < end) dropBeforeEnd += len; }
        i += len;
      });
      if (out === text) return;
      typer.value = out;
      typer.setSelectionRange(caret - dropBeforeStart, end - dropBeforeEnd);
    };

    // a deletion that cut a cell (QATT, PA, an annotated character) in two becomes the deletion of the whole cell: { value, caret } or null (as QattText.repairDeletion, for the cells of all scripts)
    const repairCut = (was, now, caret) => {
      const length = was.length - now.length;
      if (length <= 0 || caret < 0 || caret + length > was.length || was.slice(0, caret) + was.slice(caret + length) !== now) return null;
      let start = caret, end = caret + length;
      for (const m of was.matchAll(cellAny())) {
        const a = m.index, z = a + m[0].length;
        if (a < caret && caret < z) start = a;
        if (a < caret + length && caret + length < z) end = z;
      }
      return start === caret && end === caret + length ? null : { value: was.slice(0, start) + was.slice(end), caret: start };
    };
    // the text as it was before the last edit, to repair a deletion that cut a cell in two (keyboards that bypass the Backspace handler below)
    let before = '';
    typer.addEventListener('beforeinput', () => { before = typer.value; });
    const repairDeletion = () => {
      const fixed = repairCut(before, typer.value, typer.selectionStart);
      if (!fixed) return;
      typer.value = fixed.value;
      typer.setSelectionRange(fixed.caret, fixed.caret);
    };

    // Backspace and Delete remove a whole cell
    typer.addEventListener('beforeinput', e => {
      if (!o.on() || e.isComposing || (e.inputType !== 'deleteContentBackward' && e.inputType !== 'deleteContentForward')) return;
      const pos = typer.selectionStart;
      if (pos !== typer.selectionEnd) return;
      const back = e.inputType === 'deleteContentBackward', pair = typer.value.slice(back ? pos - 2 : pos, back ? pos : pos + 2) === ' \u200C';   // the space and the ZWNJ that Convert put between two readings go together
      if (pair) { e.preventDefault(); typer.setRangeText('', back ? pos - 2 : pos, back ? pos : pos + 2, 'end'); typer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: e.inputType })); return; }
      const cell = cellAt(typer.value, pos, e.inputType === 'deleteContentBackward' ? 'before' : 'after');
      if (!cell || (typer.value.codePointAt(cell.start) < 0xF0000 && !RUBY_START.test(typer.value.slice(cell.start, cell.end)))) return;   // other text: as usual
      if (e.inputType === 'deleteContentBackward' && cell.end === pos && RUBY_START.test(typer.value.slice(cell.start, cell.end))) {   // Backspace behind an annotation: first only the ruby control goes, the syllable is normal text
        e.preventDefault();
        dissolve(cell, pos);
        return;
      }
      e.preventDefault();
      // the joiners and combiners around the cell go with it (also when they stand next to it alone)
      const text = typer.value;
      let from = cell.start, to = cell.end;
      while (from >= 2 && IS_LINK(text.slice(from - 2, from))) from -= 2;
      while (to < text.length && IS_LINK(text.slice(to, to + 2))) to += 2;
      typer.setRangeText('', from, to, 'end');
      typer.setSelectionRange(from, from);
      tidy();
      o.refresh();
    });

    // an annotation becomes normal text: the ruby control behind the CJK character goes (the cursor stays behind the syllable); Escape and Backspace do it
    const dissolve = (cell, pos) => {
      const control = cell.start + Array.from(typer.value.slice(cell.start, cell.end))[0].length;
      typer.setRangeText('', control, control + 2, 'end');   // the control is one character outside the BMP: two units
      typer.setSelectionRange(pos - 2, pos - 2);
      lastPos = pos - 2;
      o.refresh();
    };
    // Escape right behind an annotated character dissolves the annotation
    typer.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !o.on()) return;
      const pos = typer.selectionStart;
      if (pos !== typer.selectionEnd) return;
      const cell = cellAt(typer.value, pos, 'before');
      if (!cell || cell.end !== pos || !RUBY_START.test(typer.value.slice(cell.start, cell.end))) return;
      e.preventDefault();
      dissolve(cell, pos);
    });

    // the cursor (and the ends of a selection) never sit inside a cell: it jumps to the end of the cell when it moved forward, else to its start
    let lastPos = 0;
    const snap = () => {
      if (!o.on() || document.activeElement !== typer) return;
      let a = typer.selectionStart, b = typer.selectionEnd;
      if (a === b) {
        const cell = cellAt(typer.value, a);
        if (cell) a = b = a > lastPos ? cell.end : cell.start;
      } else {
        return;   // a range is not changed: setting it again would close the copy/cut toolbar of the phone while the handles are dragged (copy and cut give whole cells, see below)
      }
      if (a !== typer.selectionStart || b !== typer.selectionEnd) typer.setSelectionRange(a, b, typer.selectionDirection);
      lastPos = typer.selectionStart;
    };

    // The character just typed ends the word before it. Space and Enter are swallowed when the word was converted (the cells are squares,
    // there is no space between them); any other character stays.
    const flush = (length, swallow, script) => {
      const pos = typer.selectionStart;
      if (pos !== typer.selectionEnd || pos < length) return;
      if (!NOT_LETTER.test(typer.value.slice(pos - length, pos)) || !convertBefore(pos - length, script)) return;
      o.converted();   // the word is QATT now: no Nôm candidates
      if (!swallow) return;
      const at = typer.selectionStart;
      typer.setRangeText('', at - length, at, 'end');
    };
    typer.addEventListener('input', e => {
      if (!o.on()) return;
      repairDeletion();
      if (converts() === 'none') { /* direct input: no word becomes QATT */ }
      else if (!e.isComposing && (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph')) flush(1, true, o.enterScript && o.enterScript());   // Enter takes the first slot of the key bar: the word in the other script
      else if (converts() === 'any' && !e.isComposing && e.inputType === 'insertText' && e.data && NOT_LETTER.test(e.data)) flush(e.data.length, /^\s+$/.test(e.data));
      if (!e.isComposing) tidy();
      before = typer.value;   // changes that fire no beforeinput (direct input's execCommand) must not leave an old text behind: it would pass for a deletion
      o.refresh();
    });
    // keyboards that compose whole words (Android): the space comes with the end of the composition
    typer.addEventListener('compositionend', e => setTimeout(() => {
      if (!o.on()) return;
      if (converts() === 'any' && e.data && NOT_LETTER.test(e.data.slice(-1))) flush(1, /\s/.test(e.data.slice(-1)));
      tidy();
      o.refresh();
    }, 0));


    // copy and cut give whole cells (the selection may end inside one)
    const wholeCells = () => {
      const a = typer.selectionStart, b = typer.selectionEnd;
      return a === b ? null : { start: cellAt(typer.value, a)?.start ?? a, end: cellAt(typer.value, b)?.end ?? b };
    };
    typer.addEventListener('copy', e => {
      const r = wholeCells();
      if (!r || !e.clipboardData) return;
      e.clipboardData.setData('text/plain', typer.value.slice(r.start, r.end));
      e.preventDefault();
    });
    typer.addEventListener('cut', e => {
      const r = !typer.readOnly && wholeCells();
      if (!r || !e.clipboardData) return;
      e.clipboardData.setData('text/plain', typer.value.slice(r.start, r.end));
      e.preventDefault();
      typer.setSelectionRange(r.start, r.end);
      document.execCommand('delete');   // as a deletion by the user: events, undo
    });

    document.addEventListener('selectionchange', snap);
    return { convertBefore, tidy };
  }

  // The variants of the characters before the cursor (Tham Thư, Neutral tone, Unmarked): returns a function that gives the three slots in the order neutral, tham, plain
  // (undefined = not possible now).  o.on() whether QATT is on, o.refresh() called after a variant was applied.
  function makeVariants(typer, o) {
    const utf16 = c => c > 0xFFFF ? 2 : 1;
    const variants = () => {
      if (!o.on() || typer.selectionStart !== typer.selectionEnd) return [];
      const at = typer.selectionStart, before = Array.from(typer.value.slice(0, at), ch => ch.codePointAt(0)), after = typer.value.codePointAt(at);
      if (after === JOINER || after === COMBINER) return [];   // the cursor is inside a cell
      let j = before.length - 1;
      while (j >= 0 && before[j] >= 0xF009C && before[j] <= 0xF00A3) j--;
      const pos = i => before.slice(0, i).reduce((n, c) => n + utf16(c), 0);   // the position of before[i] in the text
      const edit = (from, length, text, caret) => {
        typer.setRangeText(text, from, from + length, 'preserve');
        typer.focus({ preventScroll: true });   // the cursor stays in the field (the dropdown does not keep the focus)
        typer.setSelectionRange(caret, caret);
        o.refresh();
      };
      const list = [], str = (...cps) => String.fromCodePoint(...cps);   // `view`: the characters as they will stand, shown on the button
      // the cell that ends at index k: a letter, or a pair (letter + joiner + letter) with the letter before the joiner
      const cellEnding = k => before.slice(before[k - 1] === JOINER && k >= 2 && LETTER(before[k - 2]) ? k - 2 : k, k + 1);
      const tones = before.slice(j + 1);   // the tone marks between the letter and the cursor stand in the preview too
      if (j >= 1 && LETTER(before[j]) && (before[j] - 0xF0000) % 7 !== 1 && LETTER(before[j - 1]) && before[j - 2] !== COMBINER)   // not when the second letter is the form with stroke 1
        list.push({ id: 'tham', en: 'Tham Thư', vi: 'Tham Thư', view: str(...cellEnding(j - 1), COMBINER, before[j], ...tones), run: () => edit(pos(j), 0, str(COMBINER), at + 2) });   // before the second letter
      if (j >= 0 && LETTER(before[j]) && (before[j] - 0xF0000) % 7 === 1 && before[j - 1] !== JOINER && before[j - 1] !== COMBINER)   // the form with stroke 1 (ông) alone: the unmarked form, e.g. to give the bare consonant a tone
        list.push({ id: 'plain', en: 'Unmarked', vi: 'Dạng không đánh dấu', view: str(before[j] - 1, ...tones), run: () => edit(pos(j), 2, str(before[j] - 1), at) });
      if (j === before.length - 1 && j >= 0 && LETTER(before[j]))
        list.push({ id: 'neutral', en: 'Neutral tone', vi: 'Thanh ngang', view: str(...cellEnding(j), NEUTRAL), run: () => edit(at, 0, str(NEUTRAL), at + 2) });
      return list;
    };
    // three small buttons with a place of their own each (neutral tone, Tham Thư, unmarked): a middot and off, or a preview of the result (a click does it; the mouse does not take the focus from the field)
    const SLOTS = ['neutral', 'tham', 'plain'];
    return () => { const list = variants(); return SLOTS.map(id => list.find(v => v.id === id)); };
  }

  // Convert: with QATT characters that have a reading in the text they become Quốc Ngữ, else every Quốc Ngữ word becomes QATT; both with the decoding of the parser
  // Tham Thư is treated apart, as if the combiner were not there: the two parts of a stack are read one by one and the combiner becomes the IDS character for "above and below"
  // (U+2FF1) between their readings; the other way round such an IDS character between two QATT cells becomes the combiner again
  function convertText(text, parser) {
    const IDS_STACK = '\u2FF1', SEP = ' \u200C', COMBINER_CHAR = String.fromCodePoint(COMBINER), NEUTRAL_CHAR = String.fromCodePoint(NEUTRAL);
    // the QATT characters of a text read as Quốc Ngữ (after the decoding chosen): every cell by its reading, separated by SEP (a space and a zero width non-joiner U+200C behind it: the way back deletes this pair, a typed space has no ZWNJ and stays); other text as it is
    // the orthography qt2 (Advanced) writes a stack of three: there a stack is one syllable and is read whole (qt1 has no stacks)
    const stacks = text => parser.simple || parser.hybrid ? [text] : text.split(COMBINER_CHAR);
    const readAsQuocNgu = text => stacks(text).map(piece => {
      let out = '', afterCell = false;
      for (const [part] of piece.matchAll(QattText.CELL_ANY)) {
        const read = /^[\u{F0000}-\u{F0099}]/u.test(part) ? QattText.reading(part, parser) : '?';
        const isCell = read !== '?';   // a cell without a reading (e.g. a pair with a letter of stroke 1) stays as it is, like any other character
        if (isCell) out += (afterCell ? SEP : '') + read + (part.endsWith(NEUTRAL_CHAR) && !(parser.simple && parser.simple.separate) ? NEUTRAL_CHAR : '');   // the mark of the neutral tone stays behind the word
        else out += (afterCell && /[\p{L}\p{N}]/u.test(part) ? SEP : '') + part;
        afterCell = isCell;
      }
      return out;
    }).join(IDS_STACK);
    // every Quốc Ngữ word becomes QATT; an IDS stack character right behind and before QATT characters becomes the combiner
    const toQatt = text => text.replace(/[\p{Script=Latin}\p{M}]+/gu, w => QattText.word(w, parser) ?? w).replaceAll(SEP, '').replaceAll('\u200C', '')   // the spaces that Convert put between the readings (SEP: a space with a zero width non-joiner behind it) go again, and a ZWNJ left alone
      .replace(/(?<=[\u{F0000}-\u{F00A3}])\u2FF1(?=[\u{F0000}-\u{F0099}])/gu, COMBINER_CHAR);
    // Convert: with QATT characters that have a reading in the field they become Quốc Ngữ, else every Quốc Ngữ word becomes QATT; both with the decoding chosen
    // (the parts of a stack are cells of their own; a cell without a reading, such as a pair with a letter of stroke 1, does not count: it stays as it is, and the field can still be converted back)
    const readable = text => stacks(text).some(piece => QattText.cells(piece).some(c => QattText.reading(c.cell, parser) !== '?'));
    return readable(text) ? readAsQuocNgu(text) : toQatt(text);
  }


  // Convert for PA: PA syllables in the text become Quốc Ngữ, else every Quốc Ngữ word becomes PA (stacked)
  function convertPa(text, parser) {
    return new RegExp(PaText.SYL.source, 'u').test(text) ? PaText.read(text, parser) : PaText.convert(text, parser, { stacked: true });
  }

  // The editor of an app (apps/notes/): QATT in a text area without any editor around it. Telex always on (ime.js), a word becomes QATT at a space or other character that is no letter,
  // the cells stay whole. The app draws its own buttons.
  //   opts.parser    the VietnameseParser (decoding)
  //   opts.onChange  called after a change the field did not report itself (a variant, Convert, a new decoding)
  //   variants()     the three slots [neutral, tham, plain]: { id, view, en, vi, run() } or undefined (not possible at the cursor now)
  //   convert()      Convert as the button of the editor; setDecoding(name) writes every cell again after the decoding `name`
  function editor(field, opts) {
    const { parser } = opts, changed = () => opts.onChange && opts.onChange();
    // its own list stays closed (candidates: false); with renderItem it still finds the candidates (ime.shown after ime.refresh()) for the key bar of the app
    const ime = typeof VietIme !== 'undefined' ? new VietIme(field, { telex: true, candidates: false, renderItem: () => {}, returnSelect: false, spaceSelect: false }) : null;
    let mode = 'telex';
    wire(field, { parser, on: () => true, refresh: () => {}, converted: () => ime && ime.hide(), convertOn: () => (mode === 'direct' ? 'none' : 'any'), script: () => (mode === 'pa' ? 'pa' : 'qatt'), enterScript: () => (mode === 'pa' ? 'qatt' : 'pa') });
    const slots = makeVariants(field, { on: () => mode !== 'pa', refresh: changed });   // the variants are those of QATT
    // the Chữ Nôm candidates of the word before the cursor; while a phone keyboard composes, the word is still raw Telex
    const nomReady = ime ? VietIme.load() : Promise.resolve();
    let composing = false;
    field.addEventListener('compositionstart', () => { composing = true; });
    field.addEventListener('compositionend', () => { composing = false; });
    const candidates = () => {
      const at = field.selectionStart, next = field.value.charAt(at);
      if (!ime || at !== field.selectionEnd || (next && !NOT_LETTER.test(next))) return [];   // not in the middle of a word
      const m = WORD_END.exec(field.value.slice(0, at));
      if (!m) return [];
      ime.refresh();   // the VietIme finds the word itself (while a phone keyboard composes, as Telex)
      return ime.shown.map(({ item }) => ({ glyph: item.glyph, reading: readingOf(item.key), definition: (item.definition || '').trim(), run: () => choose(item) }));
    };
    // the glyph takes the place of the word through the VietIme (as typed text: events, the app's undo); it counts the choice and remembers it for the next syllable
    const choose = item => {
      field.focus({ preventScroll: true });
      let i = ime.shown.findIndex(s => s.item === item);
      if (i < 0) { ime.refresh(); i = ime.shown.findIndex(s => s.item.glyph === item.glyph); }
      if (i >= 0) ime.select(i);
    };
    const readingOf = key => key.replace(/(\p{Lu})/gu, ' $1').trim().toLowerCase();   // "chữNôm" → "chữ nôm" (as VietIme.lookup)
    // ----- the other script -----
    // the word before the cursor in the script that does not stand in the text: with QATT Telex PA, with PA Telex QATT (the first slot of the key bar; Enter takes it): { glyph, script, run() } or null
    const alternate = () => {
      const script = mode === 'pa' ? 'qatt' : mode === 'telex' && typeof PaText !== 'undefined' ? 'pa' : null;
      const at = field.selectionStart, next = field.value.charAt(at);
      if (!script || at !== field.selectionEnd || (next && !NOT_LETTER.test(next))) return null;
      const m = WORD_END.exec(field.value.slice(0, at));
      if (!m) return null;
      const word = composing ? VietIme.telex(m[0]) : m[0];
      const glyph = script === 'pa' ? PaText.word(word, parser, { stacked: true }) : QattText.word(word, parser);
      if (!glyph) return null;
      const start = at - m[0].length;
      return { glyph, script, run: () => {
        field.focus({ preventScroll: true });
        field.setSelectionRange(start, at);
        if (!document.execCommand('insertText', false, glyph)) {
          field.setRangeText(glyph, start, at, 'end');
          field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: glyph }));
        }
        if (ime) ime.hide();
      } };
    };
    // ----- direct input -----
    // the change goes in as typed text (events, the app's undo): the range [from, to) is replaced by text
    const put = (from, to, text) => {
      field.focus({ preventScroll: true });
      field.setSelectionRange(from, to);
      if (!document.execCommand('insertText', false, text)) {
        field.setRangeText(text, from, to, 'end');
        field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
    };
    const cpBefore = at => field.value.codePointAt(at - 2) > 0xFFFF ? field.value.codePointAt(at - 2) : field.value.charCodeAt(at - 1);   // the character that ends at `at`
    // a digit 1–8 behind a letter (and the tone marks after it) gives that tone; another digit replaces the tone
    field.addEventListener('beforeinput', e => {
      if (mode !== 'direct' || e.isComposing || e.inputType !== 'insertText' || !/^[1-8]$/.test(e.data || '')) return;
      const at = field.selectionStart;
      if (at !== field.selectionEnd) return;
      let from = at;
      while (from >= 2 && cpBefore(from) >= 0xF009C && cpBefore(from) <= 0xF00A3) from -= 2;
      if (from < 2 || !LETTER(cpBefore(from))) return;   // no letter before it: an ordinary digit
      e.preventDefault();
      put(from, at, String.fromCodePoint(0xF0000 + DIRECT_TONES[+e.data]));
    });
    // The shape k (0–21, the order of VietnameseParser.SHAPES) at the cursor: behind a letter without a joiner before it a joiner too (the two make a pair), else a space
    // right before it goes (the cells are squares). The same button again, as long as a letter of that shape stands right before the cursor (nothing else decides; a space separates two equal letters), goes through the marked forms 2, 3, 4, 5, 6, 1 and back
    // to the plain shape (the form with stroke 1 is never the second part of a pair: skipped there). After it: a plain letter right behind a marked one (not the form with stroke 1, not in a pair already) gets the joiner between them (a Hợp Thư; type the marked letter, a space, then the plain one, or iterate back to the plain form); when the iterated letter is marked and a joiner and a marked letter stand before it, the joiner goes (that is no Hợp Thư).
    function typeShape(k) {
      const base = 7 * DIRECT_ORDER[k], at = field.selectionStart;
      if (at !== field.selectionEnd) return;
      const prev = at >= 2 ? cpBefore(at) : 0;
      const J = String.fromCodePoint(JOINER), mark = c => (c - 0xF0000) % 7;
      const marked = c => LETTER(c) && mark(c) !== 0;
      // a marked letter that may be the first part of a pair: not the form with stroke 1, not itself the second part of a pair or the top of a stack
      const firstPart = end => end >= 2 && marked(cpBefore(end)) && mark(cpBefore(end)) !== 1 && !(end >= 4 && (cpBefore(end - 2) === JOINER || cpBefore(end - 2) === COMBINER));
      let from, cp;
      if (prev >= 0xF0000 + base && prev < 0xF0000 + base + 7) {   // iterate the letter before the cursor
        const inPair = at >= 4 && cpBefore(at - 2) === JOINER;
        let i = MARK_CYCLE.indexOf(prev - 0xF0000 - base);
        do i = (i + 1) % MARK_CYCLE.length; while (inPair && MARK_CYCLE[i] === 1);
        cp = 0xF0000 + base + MARK_CYCLE[i]; from = at - 2;
        // marked letter + joiner + marked letter is no Hợp Thư: the joiner goes
        if (inPair && MARK_CYCLE[i] !== 0 && marked(cpBefore(at - 4))) { put(at - 4, at, String.fromCodePoint(cp)); return; }
      } else if (LETTER(prev) && mark(prev) !== 1 && !(at >= 4 && (cpBefore(at - 2) === JOINER || cpBefore(at - 2) === COMBINER))) {
        put(at, at, J + String.fromCodePoint(0xF0000 + base)); return;   // behind a letter: a pair
      } else {
        from = field.value[at - 1] === ' ' ? at - 1 : at;   // a space right before it goes
        cp = 0xF0000 + base;
      }
      // a plain letter behind a marked one: the joiner between them makes a Hợp Thư
      put(from, at, (mark(cp) === 0 && firstPart(from) ? J : '') + String.fromCodePoint(cp));
    }

    return {
      field,
      variants: slots,
      candidates,
      alternate,
      typeShape,
      shapes: DIRECT_ORDER.map(i => String.fromCodePoint(0xF0000 + 7 * i)),   // the plain letters of the 22 shapes in that order
      setMode(m) { mode = m === 'direct' ? 'direct' : m === 'pa' && typeof PaText !== 'undefined' ? 'pa' : 'telex'; if (ime) { ime.update({ telex: mode !== 'direct' }); ime.hide(); } last = null; },
      nomReady,
      convert() { field.value = mode === 'pa' ? convertPa(field.value, parser) : convertText(field.value, parser); changed(); },
      setDecoding(name) {
        field.value = QattText.recode(field.value, parser, new VietnameseParser(name, parser.extra));
        parser.setDecoding(name);
        if (ime) ime.hide();
        changed();
      },
    };
  }
  return { editor, convertText };
})();
