/*
QATT notes: the list, the editor, the saving. Needs lang.js, parser.js, qatt-text.js, fonts.js, ime.js, notes-editor.js, notes-core.js, notes-db.js.
Routes (history, so the back button of Android works): "#/" the list, "#/n/<id>" a note. A new note is written to the store at its first autosave that is not empty.
window.notesApp = { store, ready, flush() } is for the tests.
*/
(() => {
  const $ = id => document.getElementById(id);
  const parser = new VietnameseParser('qatt');   // the table of the open note (format.decoding, VietnameseParser.TABLES); the style guide qatt by default
  const field = $('note-field');
  const state = { store: null, notes: [], current: null, inStore: false, dirty: false };
  const app = window.notesApp = { store: null, ready: false, parser, flush: () => save() };
  let saveTimer = null, snackTimer = null, deleted = null, persistAsked = false;


  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2));

  // ----- snackbar -----
  const hideSnack = () => { clearTimeout(snackTimer); $('snackbar').hidden = true; deleted = null; };
  const snack = (en, vi, { undo = false, sticky = false } = {}) => {
    clearTimeout(snackTimer);
    $('snackbar-text').textContent = Lang.t(en, vi);
    $('undo').hidden = !undo;
    $('snackbar').hidden = false;
    if (!sticky) snackTimer = setTimeout(hideSnack, 5000);
  };
  const warnUnsaved = () => snack('Notes cannot be saved on this device', 'Không thể lưu ghi chú trên thiết bị này', { sticky: true });

  // ----- list -----
  const when = ms => {
    const d = new Date(ms), now = new Date(), locale = Lang.current === 'vi' ? 'vi-VN' : undefined;
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(locale, d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  };
  function renderList() {
    const list = $('notes');
    list.textContent = '';
    state.notes.sort((a, b) => b.updated - a.updated);
    const query = $('search').value, cellReading = cell => QattText.reading(cell, parser);
    const shown = state.notes.filter(n => NotesCore.matches((n.title ? n.title + '\n' : '') + n.text, query, cellReading));
    for (const note of shown) {
      const li = document.createElement('li'), row = document.createElement('button');
      row.type = 'button'; row.className = 'note-row'; row.dataset.id = note.id;
      const look = styleOf(note);   // each note is drawn in its own style
      row.style.background = look.bg; row.style.color = look.ink; row.style.textShadow = look.shadow;
      const title = document.createElement('span'), title_ = NotesCore.title(note.text, note.title);
      title.className = 'note-title';
      if (title_) title.textContent = title_;
      else { title.setAttribute('data-vi', 'Không có tiêu đề'); title.textContent = 'Untitled'; }
      const preview = document.createElement('span'), date = document.createElement('span');
      preview.className = 'note-preview'; preview.textContent = NotesCore.preview(note.text, note.title);
      date.className = 'note-date'; date.textContent = when(note.updated);
      row.append(title, preview, date);
      li.append(row);
      list.append(li);
    }
    $('empty').hidden = state.notes.length > 0;
    $('no-results').hidden = state.notes.length === 0 || shown.length > 0;
  }

  // ----- saving -----
  const askPersist = () => {
    if (persistAsked || !navigator.storage || !navigator.storage.persist) return;
    persistAsked = true;
    navigator.storage.persist().catch(() => {});
  };
  function schedule() {
    state.dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  }
  let saving = Promise.resolve();
  function save() {
    clearTimeout(saveTimer); saveTimer = null;
    const note = state.current;
    if (!note || !state.dirty) return saving;
    state.dirty = false;
    if (field.value === '' && !note.title && !state.inStore) return saving;   // a new note that stays empty
    const clean = NotesCore.cleanText(field.value);
    if (clean !== field.value) {   // a ZWNJ behind no space is removed; the cursor keeps its place in the text
      const text = field.value, keep = n => NotesCore.cleanText(text.slice(0, n)).length;
      const a = keep(field.selectionStart), z = keep(field.selectionEnd);
      field.value = clean; field.setSelectionRange(a, z);
    }
    note.text = field.value;
    note.updated = Date.now();
    const copy = { ...note };
    saving = saving.then(async () => {
      try {
        await state.store.put(copy);
        state.inStore = true;
        const i = state.notes.findIndex(n => n.id === copy.id);
        if (i < 0) state.notes.push(copy); else state.notes[i] = copy;
        askPersist();
      } catch (e) { warnUnsaved(); }
    });
    return saving;
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  window.addEventListener('pagehide', () => { save(); });

  // ----- editor -----
  const editor = NotesEditor.editor(field, { parser, onChange: () => { schedule(); showTitle(); renderKeys(); remember(false); } });
  const showTitle = () => { $('editor-title').textContent = NotesCore.title(field.value, state.current && state.current.title); };

  // a tap on the title in the bar sets the title by hand: the title of the moment is there, selected, to be overwritten or changed a little (the first line of the text brings its QATT characters;
  // QATT is typed here as in the text); a title like the first line, or an empty one, is no title of its own
  const titleInput = $('title-input');
  NotesEditor.editor(titleInput, { parser, onChange: () => {} });
  function editTitle(on, commit) {
    if (on) {
      if (!state.current) return;
      titleInput.value = NotesCore.title(field.value, state.current.title);
      $('editor-title').hidden = true; titleInput.hidden = false; titleInput.focus(); titleInput.select();
      return;
    }
    if (titleInput.hidden) return;
    if (commit) {   // the word typed last has no space behind it yet: end it so it becomes QATT too
      const end = titleInput.value.length;
      titleInput.setRangeText(' ', end, end, 'end');
      titleInput.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: ' ' }));
    }
    titleInput.hidden = true; $('editor-title').hidden = false;
    const note = state.current, value = titleInput.value.trim(), auto = NotesCore.title(field.value);
    const next = value === '' || value === auto ? '' : value;
    if (commit && note && next !== (note.title || '')) { if (next) note.title = next; else delete note.title; schedule(); }
    showTitle();
  }
  $('editor-title').addEventListener('click', () => editTitle(true));
  titleInput.addEventListener('blur', () => editTitle(false, true));
  titleInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); editTitle(false, true); }
    else if (e.key === 'Escape') { e.preventDefault(); editTitle(false, false); }
  });
  field.addEventListener('input', () => { schedule(); showTitle(); renderKeys(); remember(true); });

  // undo and redo: the field changes by script (Telex, variants, Convert), which the browser does not undo, so the app keeps its own steps (the text and the cursor); typing within half a second is one step
  const undoLog = { steps: [], at: 0, time: 0 };
  const cursor = () => ({ text: field.value, start: field.selectionStart, end: field.selectionEnd });
  function buttons() { $('undo-btn').disabled = undoLog.at <= 0; $('redo-btn').disabled = undoLog.at >= undoLog.steps.length - 1; }
  function resetHistory() { undoLog.steps = [cursor()]; undoLog.at = 0; undoLog.time = 0; buttons(); }
  function remember(typing) {
    const last = undoLog.steps[undoLog.at];
    if (last && last.text === field.value) { if (typing) last.start = field.selectionStart, last.end = field.selectionEnd; return; }
    const now = Date.now();
    undoLog.steps.length = undoLog.at + 1;
    if (typing && undoLog.time && now - undoLog.time < 500 && undoLog.at > 0) undoLog.steps[undoLog.at] = cursor();
    else { undoLog.steps.push(cursor()); undoLog.at = undoLog.steps.length - 1; if (undoLog.steps.length > 300) { undoLog.steps.shift(); undoLog.at--; } }
    undoLog.time = typing ? now : 0;
    buttons();
  }
  function goto(i) {
    if (i < 0 || i >= undoLog.steps.length) return;
    undoLog.at = i; undoLog.time = 0;
    const s = undoLog.steps[i];
    field.value = s.text; field.setSelectionRange(s.start, s.end);
    schedule(); showTitle(); renderKeys(); buttons();
  }
  for (const [id, step] of [['undo-btn', -1], ['redo-btn', 1]]) {
    $(id).addEventListener('pointerdown', e => e.preventDefault());   // the keyboard stays
    $(id).addEventListener('click', () => goto(undoLog.at + step));
  }

  // reading mode (an existing note opens read-only, no keyboard) and editing mode (a new note, the pencil of the bar, a double tap in the text); the check mark leads back to reading
  function setEditing(on) {
    field.readOnly = !on;
    if (on) field.removeAttribute('inputmode'); else field.setAttribute('inputmode', 'none');
    const icon = $('edit-btn').querySelector('i');
    icon.className = on ? 'bi bi-check-lg' : 'bi bi-pencil';
    $('edit-btn').setAttribute('aria-pressed', String(on));
    $('edit-btn').setAttribute('aria-label', on ? Lang.t('Done', 'Xong') : Lang.t('Edit', 'Chỉnh sửa'));
    if (!on) { keybar.hidden = true; if (document.activeElement === field) field.blur(); }
    else if (document.activeElement === field) { keybar.hidden = false; renderKeys(); }   // the field kept the focus from the tap in the reading view
  }
  $('edit-btn').addEventListener('click', () => { const on = field.readOnly; setEditing(on); if (on) field.focus(); else save(); });
  let lastTap = { t: 0, x: 0, y: 0 };
  field.addEventListener('pointerup', e => {   // a double tap in the reading view starts editing (the event dblclick is not sent on every phone)
    if (!field.readOnly) return;
    if (e.timeStamp - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) { lastTap.t = 0; const at = field.selectionStart; setEditing(true); field.focus(); field.setSelectionRange(at, at); }   // the double tap selected a word: the cursor goes to its start, nothing is replaced by the next key
    else lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
  });
  document.addEventListener('langchange', () => setEditing(!field.readOnly));

  function showEditor(note, fresh) {
    state.current = note; state.inStore = !fresh; state.dirty = false;
    field.value = note.text;
    resetHistory();
    showTitle();
    closeMenu();
    $('view-list').hidden = true;
    $('view-editor').hidden = false;
    field.scrollTop = 0;
    applyStyle(note);
    applyFormat(note);
    showSeal();
    setEditing(fresh);
    if (fresh) field.focus();
  }
  async function showList() {
    await save();
    state.current = null;
    closeMenu();
    $('view-editor').hidden = true;
    $('view-list').hidden = false;
    renderList();
  }
  async function route() {
    const m = /^#\/n\/(.+)$/.exec(location.hash);
    if (!m) return showList();
    const id = decodeURIComponent(m[1]);
    if (state.current && state.current.id === id) return;
    await save();
    const note = state.notes.find(n => n.id === id);
    if (!note) { history.replaceState(null, '', '#/'); return showList(); }
    showEditor({ ...note }, false);
  }
  window.addEventListener('popstate', route);

  const go = hash => { history.pushState({ fromList: true }, '', hash); return route(); };
  // a new note (empty, or with the text of the clipboard); the first note ever is Neon night, later ones get a random style
  function openNewNote(text = '') {
    const now = Date.now(), note = { id: newId(), text, created: now, updated: now, sg: 1, format: { size: 150 }, style: NotesStyles.encode(NotesStyles.css(state.notes.length === 0 ? styleById('neon-glow') : NotesStyles.random())) };
    history.pushState({ fromList: true }, '', '#/n/' + encodeURIComponent(note.id));
    $('view-list').hidden = true;
    showEditor(note, true);
    if (text) { state.dirty = true; save(); }
  }
  $('new-note').addEventListener('click', () => openNewNote());
  $('notes').addEventListener('click', e => {
    const row = e.target.closest('.note-row');
    if (row) go('#/n/' + encodeURIComponent(row.dataset.id));
  });
  $('back').addEventListener('click', () => {
    if (history.state && history.state.fromList) history.back();
    else { history.replaceState(null, '', '#/'); route(); }
  });

  // ----- key bar: slots: while a Quốc Ngữ word stands before the cursor its Chữ Nôm candidates (more of them in a list above the bar, opened by the narrow
  // button with the triangle), else the variants of the QATT characters before the cursor in the middle two. It sits above the keyboard (the editor view is cut at the top of the keyboard) -----
  const keybar = $('keybar'), slotBtns = Array.from(document.querySelectorAll('#keybar .variant')), moreBtn = $('nom-more-btn'), morePanel = $('nom-more');
  let shownKeys = null, shown = [], rest = [], slots = 0;
  // the number of slots follows the width of the bar: 5 on a phone, up to 10 on a wide screen (the three variants stand in the first ones)
  function fitSlots() {
    const n = Math.max(5, Math.min(slotBtns.length, Math.floor((keybar.clientWidth - 60) / 62)));
    if (!keybar.clientWidth || n === slots) return;
    slots = n; shownKeys = null;
    slotBtns.forEach((btn, i) => { btn.hidden = i >= n; });
  }
  function showMore(on) {
    morePanel.hidden = !on;
    moreBtn.setAttribute('aria-expanded', String(on));
    if (!on) return;
    morePanel.replaceChildren(...rest.map((c, j) => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.textContent = c.glyph; btn.title = c.reading;
      btn.addEventListener('pointerdown', keepFocus);
      btn.addEventListener('click', () => { const now = rest[j]; showMore(false); if (now) now.run(); });
      return btn;
    }));
    morePanel.scrollTop = 0;
  }
  function renderKeys() {
    fitSlots();
    const alt = editor.alternate(), nom = editor.candidates(), list = alt ? [alt, ...nom] : nom;   // the first slot is the word in the other script (PA or QATT), then the Chữ Nôm candidates
    shown = list.length ? list.slice(0, slots) : [];
    if (!list.length) editor.variants().forEach((v, i) => { shown[i] = v; });
    rest = list.slice(slots);
    const key = (list.length ? 'n' : 'v') + slotBtns.map((b, i) => (shown[i] ? shown[i].glyph || shown[i].id + shown[i].view : '')).join() + '|' + rest.length;
    if (key === shownKeys) return;
    shownKeys = key;
    slotBtns.forEach((btn, i) => {
      const v = shown[i];
      btn.disabled = !v;
      btn.classList.toggle('nom', !!(v && v.glyph && !v.script));   // the Chữ Nôm candidates are drawn in the Nôm fonts, the PA or QATT of the first slot in its own font
      btn.textContent = v ? v.glyph || v.view : '·';
      btn.title = !v ? '' : v.script ? (v.script === 'pa' ? 'PA' : 'QATT') : v.glyph ? v.reading : Lang.t(v.en, v.vi);
    });
    moreBtn.disabled = !rest.length;
    showMore(false);
  }
  const keepFocus = e => e.preventDefault();   // a click on the bar does not take the focus (and the keyboard) from the field
  slotBtns.forEach((btn, i) => { btn.addEventListener('pointerdown', keepFocus); btn.addEventListener('click', () => { const v = shown[i]; if (v) v.run(); }); });
  moreBtn.addEventListener('pointerdown', keepFocus);
  moreBtn.addEventListener('click', () => showMore(morePanel.hidden));
  editor.nomReady.then(() => { shownKeys = null; if (!keybar.hidden) renderKeys(); });

  // the input chosen in the bar above the field (select #set-ime), for every note: QATT Telex (the key bar above), QATT direct input or PA Telex (a word becomes PA) (a bar of the 22 shapes; digits 1–8 are tones), localStorage.qattNotesIme
  const IME_KEY = 'qattNotesIme', directbar = $('directbar');
  directbar.append(...VietnameseParser.SHAPES.map((shape, k) => {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = editor.shapes[k]; btn.title = shape === 'z' ? '_' : shape;
    btn.addEventListener('pointerdown', keepFocus);
    btn.addEventListener('click', () => editor.typeShape(k));
    return btn;
  }));
  function setIme(mode, store) {
    mode = mode === 'direct' ? 'direct' : mode === 'pa' ? 'pa' : 'telex';   // QATT Telex, QATT direct input, PA Telex
    editor.setMode(mode);
    keybar.classList.toggle('direct', mode === 'direct');
    $('set-ime').value = mode;
    if (store) try { localStorage.setItem(IME_KEY, mode); } catch (e) { /* not kept */ }
  }
  $('set-ime').addEventListener('change', () => { setIme($('set-ime').value, true); field.focus(); });   // the choice stays at hand in the bar above the field; the keyboard stays
  try { setIme(localStorage.getItem(IME_KEY)); } catch (e) { setIme('telex'); }
  field.addEventListener('focus', () => { if (field.readOnly) return; keybar.hidden = false; renderKeys(); });
  field.addEventListener('blur', () => { keybar.hidden = true; showMore(false); });
  document.addEventListener('selectionchange', () => { if (document.activeElement === field) renderKeys(); });
  document.addEventListener('langchange', () => { shownKeys = null; renderKeys(); });
  const vv = window.visualViewport;
  function fitKeyboard() {   // the keyboard covers the lower part of the screen: the editor view ends above it
    const inset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    $('view-editor').style.bottom = inset + 'px';
  }
  window.addEventListener('resize', () => { if (!keybar.hidden) renderKeys(); });
  if (vv) { vv.addEventListener('resize', fitKeyboard); vv.addEventListener('scroll', fitKeyboard); }

  // ----- menu -----
  const MENUS = [['menu-btn', 'menu'], ['list-menu-btn', 'list-menu'], ['style-btn', 'style-menu'], ['align-btn', 'align-menu'], ['size-btn', 'size-menu']];
  function closeMenu() { for (const [button, menu] of MENUS) { $(menu).hidden = true; $(button).setAttribute('aria-expanded', 'false'); } }
  for (const [button, menu] of MENUS) $(button).addEventListener('click', e => {
    e.stopPropagation();
    const open = $(menu).hidden;
    closeMenu();
    $(menu).hidden = !open;
    $(button).setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', e => { if (!e.target.closest('.menu')) closeMenu(); });
  $('convert').addEventListener('click', () => { editor.convert(); closeMenu(); });
  for (const id of ['convert', 'set-bold', 'set-italic', 'align-btn', 'size-btn']) $(id).addEventListener('pointerdown', e => e.preventDefault());   // the keyboard stays
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

  // ----- search, export, import -----
  let searchTimer = null;
  $('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderList, 150); });
  $('search-toggle').addEventListener('click', () => {
    const open = $('search-bar').hidden;
    $('search-bar').hidden = !open;
    if (open) $('search').focus(); else { $('search').value = ''; renderList(); }
  });
  const ERRORS_VI = { 'Not a notes file': 'Không phải tệp ghi chú', 'The file has an invalid note': 'Tệp có ghi chú không hợp lệ' };
  $('export').addEventListener('click', async () => {
    closeMenu();
    await save();
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    const name = `qatt-notes-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
    const file = new File([NotesCore.exportJSON(state.notes)], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  $('import').addEventListener('click', () => { closeMenu(); $('import-file').value = ''; $('import-file').click(); });
  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0];
    if (!file) return;
    const parsed = NotesCore.parseImport(await file.text());
    if (!parsed.ok) { snack(parsed.error, ERRORS_VI[parsed.error] || parsed.error); return; }
    const merged = NotesCore.merge(state.notes, parsed.notes.map(NotesCore.upgrade));
    try { await state.store.putMany(merged.notes); } catch (e) { warnUnsaved(); return; }
    state.notes = merged.notes;
    renderList();
    snack(`Imported ${merged.added}, updated ${merged.updated}`, `Đã nhập ${merged.added}, cập nhật ${merged.updated}`);
  });

  // the language (the site menu bar is not in the app): EN | VI in the bar of the list, the current one is lit
  const langLabel = () => document.querySelectorAll('#lang-switch button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === Lang.current)));
  document.querySelectorAll('#lang-switch button').forEach(b => b.addEventListener('click', () => Lang.set(b.dataset.lang)));
  document.addEventListener('langchange', () => { langLabel(); renderList(); });
  langLabel();

  // ----- font, style, size, alignment, table -----
  // the format (font, size, alignment, table (decoding), bold, italic) belongs to the note: note.format holds what differs from the defaults; user = chosen in the menu (stored in the note), else only shown
  const FONTS = qattFontsShown();   // js/fonts.js decides which fonts this visitor has, and its default is the default here (Pen: the QATT letters of Pen Medium, CJK and Chữ Nôm characters from the big file of the Chunom site, loaded only when one is shown)
  const FORMAT_DEFAULTS = { font: (FONTS.find(f => f.default) || FONTS[0]).family, size: 100, align: 'left', decoding: 'qatt', bold: false, italic: false };
  const formatOf = note => ({ ...FORMAT_DEFAULTS, ...(note && note.format && typeof note.format === 'object' ? note.format : {}) });
  const keepFormat = (key, value) => { const note = state.current; if (!note) return; note.format = { ...(note.format || {}), [key]: value }; schedule(); };
  const setFont = (family, user) => {
    if (typeof QATT_FONT_RENAMED !== 'undefined' && QATT_FONT_RENAMED[family]) family = QATT_FONT_RENAMED[family];   // a font that was renamed (js/fonts.js)
    if (!FONTS.some(f => f.family === family)) family = FORMAT_DEFAULTS.font;
    document.documentElement.style.setProperty('--qfont', `"${family}"`);
    document.documentElement.style.setProperty('--pafont', paFontStack(family).map(f => `"${f}"`).join(', '));   // the PA font behind the font chosen (PA text: U+F00D0.., js/fonts.js PA_FONTS)
    document.documentElement.style.setProperty('--qfont-field', qattFieldFont(family));   // the text field only: also the Latin of the font where it has a big font (js/fonts.js, big)
    if (user) keepFormat('font', family);
    document.querySelectorAll('#set-font button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.font === family)));
  };
  const pickFont = family => { setFont(family, true); closeMenu(); };
  const sampleText = () => ['quốc', 'âm', 'tân', 'tự'].map(w => QattText.word(w, parser) || '').join('');   // the sample of fonts and styles, written with the table of the note
  const refreshSamples = () => { const text = sampleText(); document.querySelectorAll('.qsample, .style-sample').forEach(e => { e.textContent = text; }); };
  for (const f of FONTS) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.font = f.family; b.setAttribute('role', 'radio');
    const q = document.createElement('span'), label = document.createElement('span');
    q.className = 'qsample'; q.style.fontFamily = `"${f.family}", system-ui, sans-serif`;
    label.textContent = f.label;
    b.append(q, label);
    b.addEventListener('click', () => pickFont(f.family));
    $('set-font').append(b);
  }
  setFont(FORMAT_DEFAULTS.font);

  // the style of a note is stored in the note as css (base64), not as a name; a note without a (valid) style has the default one
  const styleById = id => NotesStyles.list.find(s => s.id === id) || NotesStyles.list.find(s => s.id === NotesStyles.defaultId);
  function styleOf(note) {
    return NotesStyles.parse(NotesStyles.decode(note.style || '')) || NotesStyles.parse(NotesStyles.css(styleById(NotesStyles.defaultId)));
  }
  function applyStyle(note) {
    NotesStyles.apply(styleOf(note));
    const current = NotesStyles.decode(note.style || '') || NotesStyles.css(styleById(NotesStyles.defaultId));
    document.querySelectorAll('#set-style button').forEach(b => b.setAttribute('aria-checked', String(NotesStyles.css(styleById(b.dataset.style)) === current)));
  }
  const setStyle = id => {
    const note = state.current;
    if (!note) return;
    note.style = NotesStyles.encode(NotesStyles.css(styleById(id)));
    applyStyle(note);
    schedule();
    closeMenu();
  };
  for (const s of NotesStyles.list) {
    const b = document.createElement('button'), box = document.createElement('span'), label = document.createElement('span');
    b.type = 'button'; b.dataset.style = s.id; b.setAttribute('role', 'radio');
    box.className = 'style-sample';
    box.style.background = s.bg; box.style.color = s.ink; box.style.textShadow = s.shadow;
    label.textContent = s.en; label.setAttribute('data-vi', s.vi);
    b.append(box, label);
    b.addEventListener('click', () => setStyle(s.id));
    $('set-style').append(b);
  }

  const setSize = (value, user) => {
    value = Math.min(400, Math.max(50, Number(value) || 100));
    $('set-size').value = value; $('size-label').textContent = $('size-btn-label').textContent = value + '%';
    field.style.fontSize = Math.round(value * 0.363) + 'px';   // 100% is 36 pixels as in the editor of qatt.org
    if (user) keepFormat('size', value);
  };
  $('set-size').addEventListener('input', () => setSize($('set-size').value, true));

  // left, centred, vertical centred or vertical (vertical lines from right to left): one choice of four
  const setAlign = (value, user) => {
    if (!['left', 'center', 'vertical-center', 'vertical'].includes(value)) value = 'left';
    field.classList.toggle('vertical', value.startsWith('vertical'));
    field.classList.toggle('align-center', value === 'center' || value === 'vertical-center');
    document.querySelectorAll('#set-align button').forEach(b => { const on = b.dataset.align === value; b.setAttribute('aria-checked', String(on)); if (on) $('align-btn').firstElementChild.className = b.firstElementChild.className; });   // the button of the bar shows the icon of the choice
    if (user) keepFormat('align', value);
  };
  document.querySelectorAll('#set-align button').forEach(b => b.addEventListener('click', () => { setAlign(b.dataset.align, true); closeMenu(); }));

  const emphasis = {};
  // bold and italic (the browser slants and thickens the strokes of the font; kept on this device like the font)
  for (const [key, id] of [['bold', 'set-bold'], ['italic', 'set-italic']]) {
    const set = (on, user) => { field.classList.toggle(key, on); $(id).setAttribute('aria-pressed', String(on)); if (user) keepFormat(key, on); };
    $(id).addEventListener('click', () => { set(!field.classList.contains(key), true); closeMenu(); });
    emphasis[key] = set;
  }

  function applyFormat(note) {
    const f = formatOf(note);
    setFont(f.font); setSize(f.size); setAlign(f.align);
    emphasis.bold(f.bold === true); emphasis.italic(f.italic === true);
    useDecoding(f.decoding);
  }

  // the tables of parser.js (VietnameseParser.TABLES): the style guide, then the decodings; the choice belongs to the note
  // a table marked hidden (qode) is offered only while the open note has it (notes of the time before the style guide)
  const tableOption = ([name, label, vi]) => { const o = new Option(label, name); o.setAttribute('data-vi', vi); return o; };
  for (const t of VietnameseParser.TABLES) if (!t[3]) $('set-decoding').append(tableOption(t));
  function useDecoding(name) {   // the reading of the note: only the table changes, the text stays as it is
    const select = $('set-decoding');
    for (const o of Array.from(select.options)) if (o.dataset.hidden && o.value !== name) o.remove();
    const hidden = VietnameseParser.TABLES.find(t => t[3] && t[0] === name);
    if (hidden && !Array.from(select.options).some(o => o.value === name)) { const o = tableOption(hidden); o.dataset.hidden = '1'; select.append(o); }
    if (!Array.from(select.options).some(o => o.value === name)) name = 'qatt';
    select.value = name;
    parser.setDecoding(name);
    refreshSamples();
  }
  $('set-decoding').addEventListener('change', () => {
    const name = $('set-decoding').value;
    keepFormat('decoding', name);
    if (window.QattStats) QattStats.event('decoding_switch', name);
    editor.setDecoding(name);   // every cell read with the old table and written with the new one
    refreshSamples();
    closeMenu();
  });

  // ----- delete and undo -----
  // ----- the seal (note.seal = { text, x, y }): red characters in a red frame over the text (inside transparent), its size after its characters, with the characters asked for ("tân tự" at first) in the default QATT font, in columns of two
  // from right to left; it takes no part in the text (no selection, no focus, no keys), it can only be dragged; x, y = its centre as a part of the width and height of the field.
  // A new seal stands in the lower left quarter; the menu entry asks again for its text, an empty text removes it -----
  const seal = $('seal'), SEAL_DEFAULT = 'tân tự';
  document.documentElement.style.setProperty('--seal-font', `"${QATT_FONTS.find(f => f.default).family}"`);
  const sealCells = text => text.split(/\s+/).filter(Boolean);
  function placeSeal() {
    const s = state.current && state.current.seal;
    if (!s || seal.hidden) return;
    const box = seal.parentNode, w = box.clientWidth, h = box.clientHeight, sw = seal.offsetWidth, sh = seal.offsetHeight;
    seal.style.left = Math.max(0, Math.min(w - sw, s.x * w - sw / 2)) + 'px';
    seal.style.top = Math.max(0, Math.min(h - sh, s.y * h - sh / 2)) + 'px';
  }
  function showSeal() {
    const s = state.current && state.current.seal;
    const label = $('seal-label');
    label.dataset.en = s ? 'Edit seal' : 'Add seal'; label.dataset.vi = s ? 'Sửa ấn' : 'Thêm ấn';   // what lang.js shows
    label.textContent = Lang.current === 'vi' ? label.dataset.vi : label.dataset.en;
    seal.hidden = !s;
    if (!s) return;
    const cells = sealCells(s.text), one = cells.length === 1, cols = Math.max(1, Math.ceil(cells.length / 2));
    const em = one ? 1.7 : 1.25;   // the seal grows with its characters: one alone is larger, else columns of two
    seal.replaceChildren(...Array.from({ length: cols }, (_, c) => {
      const col = document.createElement('span');
      col.className = 'col';
      for (const cell of cells.slice(c * 2, c * 2 + 2)) { const span = document.createElement('span'); span.className = 'cell'; span.textContent = cell; span.style.fontSize = em + 'rem'; col.append(span); }
      return col;
    }));
    placeSeal();
  }
  // a word of the text typed: Quốc Ngữ becomes QATT with the table of the note, QATT stays
  const toSealText = text => sealCells(text).map(w => /[\u{F0000}-\u{F00A3}]/u.test(w) ? w : NotesEditor.convertText(w, parser).replace(/[\s‌]+/g, '')).join(' ');
  const sealReading = text => sealCells(text).map(w => /[\u{F0000}-\u{F00A3}]/u.test(w) ? NotesEditor.convertText(w, parser).replace(/[\s‌]+/g, ' ').trim() : w).join(' ');
  $('menu-seal').addEventListener('click', () => {
    closeMenu();
    const note = state.current;
    if (!note) return;
    const answer = window.prompt(Lang.t('Text of the seal', 'Chữ trong ấn'), note.seal ? sealReading(note.seal.text) : SEAL_DEFAULT);
    if (answer === null) return;   // cancelled: nothing changes
    const text = toSealText(answer.trim()).slice(0, 200);
    if (!text) delete note.seal;
    else note.seal = { text, x: note.seal ? note.seal.x : .25, y: note.seal ? note.seal.y : .75 };
    showSeal();
    schedule();
  });
  // dragging: the keyboard stays, nothing of the text is selected
  let drag = null;
  seal.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    const r = seal.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2) };
    seal.setPointerCapture(e.pointerId); seal.classList.add('dragging');
  });
  seal.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id || !state.current || !state.current.seal) return;
    const box = seal.parentNode.getBoundingClientRect(), hw = seal.offsetWidth / 2, hh = seal.offsetHeight / 2;
    const x = Math.max(hw, Math.min(box.width - hw, e.clientX - drag.dx - box.left)), y = Math.max(hh, Math.min(box.height - hh, e.clientY - drag.dy - box.top));
    state.current.seal.x = x / box.width; state.current.seal.y = y / box.height;
    placeSeal();
  });
  const endDrag = e => { if (!drag || e.pointerId !== drag.id) return; drag = null; seal.classList.remove('dragging'); schedule(); };
  seal.addEventListener('pointerup', endDrag);
  seal.addEventListener('pointercancel', endDrag);
  for (const type of ['click', 'dblclick', 'contextmenu', 'mousedown', 'touchstart']) seal.addEventListener(type, e => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
  window.addEventListener('resize', placeSeal);

  $('menu-delete').addEventListener('click', async () => {
    const note = state.current;
    if (!note) return;
    clearTimeout(saveTimer); saveTimer = null; state.dirty = false;
    const wasStored = state.inStore, snapshot = { ...note, text: field.value };
    state.current = null;
    closeMenu();
    await saving;   // a save that is already running ends before the note is removed
    if (wasStored) {
      try { await state.store.remove(note.id); } catch (e) { warnUnsaved(); }
      state.notes = state.notes.filter(n => n.id !== note.id);
    }
    if (snapshot.text !== '' || wasStored) { snack('Deleted', 'Đã xóa', { undo: true }); deleted = snapshot; }
    if (history.state && history.state.fromList) history.back(); else { history.replaceState(null, '', '#/'); route(); }
  });
  $('undo').addEventListener('click', async () => {
    const note = deleted;
    if (!note) return;
    hideSnack();
    try { await state.store.put(note); } catch (e) { warnUnsaved(); }
    state.notes.push(note);
    renderList();
  });

  // ----- the clipboard: the button "Check clipboard" (bottom left of the list) shows its text in a card (Save makes a note of it); everywhere in the app a hint of 4 seconds says when it holds CJKV or QATT/PA characters -----
  const CJKV_CHARS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u,   // Chinese characters, Chữ Nôm, kana, hangul
     PUA_CHARS = /[\u{F0000}-\u{10FFFF}]/u;   // the private use plane from U+F0000: QATT and PA
  const clip = $('clip'), hint = $('cliphint');
  let clipText = '', clipChecking = false, clipRead = false, hintTimer = null, lastHint = 0;
  // the font of the card: its own choice, kept (localStorage.qattNotesClipFont); else the font of a new note
  let clipFont = FORMAT_DEFAULTS.font;
  try { clipFont = localStorage.getItem('qattNotesClipFont') || clipFont; } catch (e) { /* no storage */ }
  if (!FONTS.some(f => f.family === clipFont)) clipFont = FORMAT_DEFAULTS.font;
  const applyClipFont = () => { $('clip-text').style.setProperty('--clip-font', qattFieldFont(clipFont)); $('clip-text').style.setProperty('--pafont', paFontStack(clipFont).map(f => `"${f}"`).join(', ')); $('clip-font').value = clipFont; };
  for (const f of FONTS) { const o = document.createElement('option'); o.value = f.family; o.textContent = f.label; $('clip-font').append(o); }
  $('clip-font').addEventListener('change', () => { clipFont = $('clip-font').value; try { localStorage.setItem('qattNotesClipFont', clipFont); } catch (e) { /* no storage */ } applyClipFont(); });
  applyClipFont();
  function closeClip() { clip.hidden = true; clipText = ''; }
  function showClip(text) {
    hideHint();
    clipText = text;
    $('clip-text').textContent = text;
    $('clip-text').parentNode.scrollTop = 0;
    clip.hidden = false;
  }
  // the text of the last hint is remembered (length and hash): the same text gets no second hint
  const HINT_KEY = 'qattNotesHint';
  const hintKey = text => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0; return text.length + ':' + h; };
  const seenHint = text => { try { return localStorage.getItem(HINT_KEY) === hintKey(text); } catch (e) { return false; } };
  const rememberHint = text => { try { localStorage.setItem(HINT_KEY, hintKey(text)); } catch (e) { /* no storage: it may show again */ } };
  function hideHint() { clearTimeout(hintTimer); hint.hidden = true; }
  $('cliphint-close').addEventListener('click', () => hideHint());
  function showHint(en, vi, text) {
    clearTimeout(hintTimer);
    $('cliphint-text').textContent = Lang.t(en, vi);
    hint.onclick = null;
    $('cliphint-show').onclick = () => showClip(text);
    hint.hidden = false;
    hintTimer = setTimeout(hideHint, 4000);
  }
  // manual = the button of the list: a tap, so Chrome may ask for the permission; it shows whatever text is there and every outcome says something
  // automatic = when the app comes to the front (in every view): a hint if the text has CJKV or private use characters
  async function checkClipboard(manual = false) {
    manual = manual === true;
    if (!clip.hidden) return;
    if (!manual && (clipChecking || document.visibilityState !== 'visible' || !app.ready || Date.now() - lastHint < 1500 || !navigator.clipboard || !navigator.clipboard.readText)) return;
    if (manual && !(navigator.clipboard && navigator.clipboard.readText)) return snack('The clipboard cannot be read here', 'Không đọc được bộ nhớ tạm ở đây');
    clipChecking = true;
    try {
      let text = await navigator.clipboard.readText();
      // right after the start the browser may still answer with an empty text: the empty answer is no proof, so ask again before saying "empty"
      if (!text || !text.trim()) { await new Promise(r => setTimeout(r, 800)); text = await navigator.clipboard.readText(); }
      if (!text || !text.trim()) { if (manual) snack('The clipboard is empty', 'Bộ nhớ tạm trống'); return; }   // clipRead stays false: the automatic check keeps trying
      clipRead = true;
      if (manual) return showClip(text);
      if (seenHint(text)) return;
      if (CJKV_CHARS.test(text)) { lastHint = Date.now(); rememberHint(text); showHint('The clipboard contains CJKV', 'Bộ nhớ tạm có chữ CJKV', text); }
      else if (PUA_CHARS.test(text)) { lastHint = Date.now(); rememberHint(text); showHint('The clipboard contains QATT or PA', 'Bộ nhớ tạm có chữ QATT hoặc PA', text); }
    } catch (e) {   // no permission yet, or the page has no focus: the automatic check tries again later, the manual one says it
      if (manual) snack('The clipboard cannot be read: allow it in the browser', 'Không đọc được bộ nhớ tạm: hãy cho phép trong trình duyệt');
    } finally { clipChecking = false; }
  }
  $('clip-check').addEventListener('click', () => checkClipboard(true));
  $('clip-close').addEventListener('click', closeClip);
  clip.addEventListener('click', e => { if (e.target === clip) closeClip(); });
  $('clip-save').addEventListener('click', async () => {
    const text = clipText;
    closeClip();
    if (!text) return;
    await save();
    openNewNote(text);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !clip.hidden) closeClip(); });
  document.addEventListener('visibilitychange', () => checkClipboard());
  window.addEventListener('focus', () => checkClipboard());
  document.addEventListener('pointerdown', () => { if (!clipRead) checkClipboard(); }, true);   // a tap gives the page the focus it may not have had at the start
  app.checkClipboard = checkClipboard;

  document.addEventListener('gesturestart', e => e.preventDefault());   // Safari ignores user-scalable=no

  // ----- offline: the service worker (sw.js) -----
  // A new version: the app asks the server for sw.js at the start and when it comes to the front, at most every 5 minutes (about 1–3 KB). A changed sw.js (a new CACHE)
  // installs itself and takes over (skipWaiting, clients.claim); the page then saves, notes where it was (the note, editing or not, the cursor) and loads again.
  const UPDATE_EVERY = 5 * 60 * 1000, CHECKED_KEY = 'qattNotesUpdateCheck', RESUME_KEY = 'qattNotesResume';
  let registration = null, reloading = false;
  function checkUpdate(force) {
    if (!registration) return;
    const now = Date.now();
    let last = 0;
    try { last = +localStorage.getItem(CHECKED_KEY) || 0; } catch (e) { /* no storage: every time */ }
    if (!force && now - last < UPDATE_EVERY) return;
    try { localStorage.setItem(CHECKED_KEY, String(now)); } catch (e) { /* as above */ }
    registration.update().catch(() => {});
  }
  // saves, notes the place (the note, editing or not, the cursor, the scroll) and loads the page again; resume() then says that the app was updated
  async function reloadKeepingPlace() {
    if (reloading) return;
    reloading = true;
    await save();
    try {
      sessionStorage.setItem(RESUME_KEY, JSON.stringify(state.current ? { id: state.current.id, editing: !field.readOnly, start: field.selectionStart, end: field.selectionEnd, scroll: field.scrollTop } : {}));
    } catch (e) { /* the place is not kept */ }
    location.reload();
  }
  // the version of the app (the number of its cache, qatt-notes-vN of sw.js) and the build of the fonts (fonts/version.json of qtng/cdn), under the menu of the list
  async function showVersion() {
    let v = '';
    try { v = ((await caches.keys()).map(k => /^qatt-notes-v(\d+)$/.exec(k)).filter(Boolean).map(m => +m[1]).sort((a, b) => b - a)[0]) || ''; } catch (e) { /* no cache: no number */ }
    let fonts = '';
    try { fonts = JSON.parse(localStorage.qattFontVer).build || ''; } catch (e) { /* no list yet */ }
    $('version').textContent = Lang.t('Version', 'Phiên bản') + ' ' + (v || '–') + ' · ' + Lang.t('Fonts', 'Phông chữ') + ' ' + (fonts || '–');
  }
  // the menu entry "Check for updates": asks the server for a new app (sw.js) and for new fonts at once, and says what it found
  let checking = false;
  async function checkUpdateByHand() {
    if (checking) return;
    checking = true;
    snack('Checking for updates…', 'Đang kiểm tra cập nhật…', { sticky: true });
    let appNew = false, failed = false;
    if (registration) {
      try { const reg = (await registration.update()) || registration; appNew = !!(reg.installing || reg.waiting); } catch (e) { failed = true; }
    } else failed = true;
    let fontsNew = false;
    if (typeof qattFontCheck === 'function') { const r = await qattFontCheck(true); if (r === null) failed = true; else fontsNew = r; }
    try { localStorage.setItem(CHECKED_KEY, String(Date.now())); } catch (e) { /* as above */ }
    checking = false;
    if (appNew) { snack('New version found, updating…', 'Đã tìm thấy phiên bản mới, đang cập nhật…', { sticky: true }); return; }   // the new worker takes over and the page loads again
    if (fontsNew) { snack('New fonts found, updating…', 'Đã tìm thấy phông chữ mới, đang cập nhật…', { sticky: true }); setTimeout(reloadKeepingPlace, 600); return; }
    await showVersion();
    if (failed) snack('Could not check for updates (offline?)', 'Không thể kiểm tra cập nhật (đang ngoại tuyến?)');
    else snack('You have the latest version', 'Bạn đang dùng phiên bản mới nhất');
  }
  $('update-check').addEventListener('click', () => { closeMenu(); checkUpdateByHand(); });
  // the menu entry "Font versions": the build of the fonts (fonts/version.json of qtng/cdn) and, per font of the list, the date of the last change of its files (UTC, as in the list):
  // the QATT letters and, for a font with Chữ Nôm, the big font (its slices and Latin); a date later than the first list this browser saw (the base) is marked: that file is loaded with ?v=<date>
  const fontinfo = $('fontinfo');
  // the age of a date of the list (UTC): whole days "3d", under a day whole hours "5h"
  function fontAge(d) {
    const ms = Date.now() - Date.parse(d.replace(' ', 'T') + ':00Z');
    if (!(ms >= 0)) return '0h';
    const days = Math.floor(ms / 864e5);
    return days > 0 ? days + 'd' : Math.floor(ms / 36e5) + 'h';
  }
  function showFontInfo() {
    let ver = {};
    try { ver = JSON.parse(localStorage.qattFontVer) || {}; } catch (e) { /* no list yet */ }
    const fonts = ver.fonts || {}, base = ver.base || {};
    $('fontinfo-title').textContent = Lang.t('Fonts', 'Phông chữ') + ' · Build ' + (ver.build || '–') + ' · UTC';
    const list = $('fontinfo-list');
    list.textContent = '';
    for (const f of qattFontsShown()) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'fontinfo-name';
      name.textContent = f.label;
      const dates = document.createElement('span');
      dates.className = 'fontinfo-dates';
      const keys = (f.file ? [f.file] : []).concat(f.big ? [f.big] : []);
      keys.forEach((k, i) => {
        const line = document.createElement('div');
        const d = fonts[k];
        line.textContent = (keys.length > 1 ? (i ? 'Nôm ' : 'QATT ') : '') + (d ? d + ' ' + fontAge(d) : '–');
        if (d && base[k] !== d) { line.className = 'fontinfo-new'; line.textContent += ' ↑'; }
        dates.appendChild(line);
      });
      li.append(name, dates);
      list.appendChild(li);
    }
    const note = document.createElement('li');
    note.className = 'fontinfo-note';
    note.textContent = (ver.at ? Lang.t('Checked', 'Đã kiểm tra') + ' ' + new Date(ver.at).toLocaleString() + ' · ' : '') + Lang.t('↑ = newer than the first list of this device', '↑ = mới hơn danh sách đầu tiên của thiết bị này');
    list.appendChild(note);
    list.parentNode.scrollTop = 0;
    fontinfo.hidden = false;
  }
  $('font-list').addEventListener('click', () => { closeMenu(); showFontInfo(); });
  $('fontinfo-close').addEventListener('click', () => { fontinfo.hidden = true; });
  fontinfo.addEventListener('click', e => { if (e.target === fontinfo) fontinfo.hidden = true; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fontinfo.hidden = true; });
  $('list-menu-btn').addEventListener('click', showVersion);
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;   // the first install is no update
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) reloadKeepingPlace(); });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).then(r => { registration = r; checkUpdate(true); }).catch(() => {}));   // updateViaCache: the check never takes sw.js from the HTTP cache (GitHub Pages: 4 hours)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(false); });
  }
  app.checkUpdate = checkUpdate;
  // after the reload of an update: the same place again, and a word about it
  function resume() {
    let place = null;
    try { place = JSON.parse(sessionStorage.getItem(RESUME_KEY) || 'null'); sessionStorage.removeItem(RESUME_KEY); } catch (e) { /* nothing to resume */ }
    if (!place) return;
    if (place.id && state.current && state.current.id === place.id && place.editing) {
      setEditing(true);
      field.focus();
      field.setSelectionRange(place.start || 0, place.end || 0);
    }
    if (place.id && state.current && state.current.id === place.id) field.scrollTop = place.scroll || 0;
    snack('Updated to the latest version', 'Đã cập nhật lên phiên bản mới nhất');
  }

  // the title leads to qatt.org: in the installed app in a new window (the browser), on the website in the same window
  if ((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone) { $('app-home').target = '_blank'; $('app-home').rel = 'noopener'; }

  // ----- start -----
  (async () => {
    try {
      state.store = await NotesDB.open(); state.notes = await state.store.all();
      const old = new Set(state.notes.filter(n => n.sg !== 1).map(n => n.id));   // from before the style guide: they get the name of their table once
      if (old.size) { state.notes = state.notes.map(NotesCore.upgrade); await state.store.putMany(state.notes.filter(n => old.has(n.id))); }
    }
    catch (e) { state.store = NotesDB.memory(); warnUnsaved(); }
    refreshSamples();
    app.store = state.store;
    await route();
    if (state.notes.length === 0 && !state.current) $('new-note').click();   // nothing written yet: straight to the editor
    resume();
    app.ready = true;
    for (const wait of [0, 700, 2000, 4000]) { await new Promise(r => setTimeout(r, wait)); await checkClipboard(); if (clipRead) break; }
  })();
})();
