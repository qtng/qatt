/*
The logic of the notes app (apps/notes/) that needs no browser: titles, search text, export and import. Needs the global QattText (js/qatt-text.js) for the cells of QATT text.
A note is { id, text, created, updated } (milliseconds) and may have format: { font, size, align, decoding, bold, italic } (only what differs from the defaults) and style: the css of its style (background, color, text-shadow) as base64 (a string of at most 50000 characters, else it is dropped), and seal: { text, x, y } (a red seal over the text: its characters (QATT cells separated by spaces, at most 200 characters), the place of its centre as a part of the width and height of the field, 0 to 1).

  NotesCore.title(text, custom)               the title set by hand (note.title) if it has a character that is no space, else the first line with a character that is no space, trimmed, at most 80 code points ("" if none)
  NotesCore.preview(text, custom)             the text after the title line (all of it when a title was set by hand) on one line, at most 120 code points
  NotesCore.fold(s)                           lowercase without accents, đ as d: what the search compares
  NotesCore.readingText(text, cellReading)    the text with every QATT cell written as its reading (cellReading(cell) -> string, "?" if none)
  NotesCore.matches(text, query, cellReading) whether the folded query is in the text or in its readings (an empty query matches)
  NotesCore.exportJSON(notes)                 the file { version: 1, notes }
  NotesCore.parseImport(json)                 { ok: true, notes } or { ok: false, error }; nothing partial: one bad note refuses the file
  NotesCore.upgrade(note)                     the note with the name of its table: before sg: 2 a note without decoding was written in the table qatt (the style guide, now
                                              Style Guide (Classic); before sg: 1 "qatt" meant the decoding qatt.org: such notes became the style guide); the codes qa1, qa2 (until 2026-12-16) are gone: such a note gets the default; a table that Notes offers stays,
                                              any other becomes qatt; the default (VietnameseParser.DEFAULT, qt2; until 2026-12-18 qt3, now not offered: such a note gets the default) is not stored; the text does not change; then sg: 2 (new notes have it). The note itself if it has sg
  NotesCore.merge(existing, incoming)         by id, the larger `updated` wins (equal: the existing one stays), sorted by `updated` descending: { notes, added, updated }
*/
const NotesCore = (() => {
  // the format of a note ({ font, size, align, decoding, bold, italic }): only valid values are kept
  const cleanFormat = f => {
    if (!f || typeof f !== "object") return null;
    const out = {};
    if (typeof f.font === "string" && f.font.length <= 60) out.font = f.font;
    if (Number.isFinite(f.size)) out.size = Math.min(400, Math.max(50, f.size));
    if (["left", "center", "vertical-center", "vertical"].includes(f.align)) out.align = f.align;
    if (typeof f.decoding === "string" && /^[a-z][a-z0-9_-]*$/.test(f.decoding) && f.decoding.length <= 40) out.decoding = f.decoding;
    if (typeof f.bold === "boolean") out.bold = f.bold;
    if (typeof f.italic === "boolean") out.italic = f.italic;
    return Object.keys(out).length ? out : null;
  };
  // the seal of a note ({ text, x, y }): null if it is not valid
  const cleanSeal = s => s && typeof s === "object" && typeof s.text === "string" && /\S/.test(s.text) && s.text.length <= 200 && Number.isFinite(s.x) && Number.isFinite(s.y)
    ? { text: s.text.trim(), x: Math.min(1, Math.max(0, s.x)), y: Math.min(1, Math.max(0, s.y)) } : null;
  const cut = (s, n) => Array.from(s).slice(0, n).join("");
  const lines = text => text.split(/\r?\n/);
  const titleIndex = text => lines(text).findIndex(l => /\S/.test(l));

  const title = (text, custom) => {
    if (typeof custom === "string" && /\S/.test(custom)) return cut(custom.trim(), 80);
    const i = titleIndex(text);
    return i < 0 ? "" : cut(lines(text)[i].trim(), 80);
  };
  const preview = (text, custom) => {
    const i = typeof custom === "string" && /\S/.test(custom) ? -1 : titleIndex(text);   // a title set by hand leaves the whole text to the preview
    return i < 0 && !/\S/.test(text) ? "" : cut(lines(text).slice(i + 1).map(l => l.trim()).filter(Boolean).join(" "), 120);
  };

  const fold = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");

  const readingText = (text, cellReading) => text.replace(QattText.CELL, cell => {
    const r = cellReading(cell);
    return r && r !== "?" ? ` ${r} ` : cell;
  });
  const matches = (text, query, cellReading) => {
    const q = fold(query).trim();
    return !q || fold(text).includes(q) || fold(readingText(text, cellReading)).includes(q);
  };

  // a table that Notes offers (VietnameseParser.TABLES without the hidden ones)
  const offered = name => typeof VietnameseParser !== "undefined" && VietnameseParser.TABLES.some(t => t[0] === name && !t[3]);
  const upgrade = note => {
    let { decoding, ...rest } = note.format || {};
    if (note.sg === 2 && (!decoding || offered(decoding))) return note;
    if (note.sg === 2) decoding = undefined;   // a table no longer offered: the default
    else {
      if (!decoding || !offered(decoding)) decoding = "qatt";   // no decoding meant the style guide
    }
    const fallback = typeof VietnameseParser !== "undefined" ? VietnameseParser.DEFAULT : "qt2";
    return { ...note, format: decoding && decoding !== fallback ? { ...rest, decoding } : rest, sg: 2 };
  };

  const exportJSON = notes => JSON.stringify({ version: 1, notes });

  const validNote = n => n && typeof n === "object" && typeof n.id === "string" && n.id !== "" && typeof n.text === "string"
    && Number.isFinite(n.created) && Number.isFinite(n.updated);
  const parseImport = json => {
    let data;
    try { data = JSON.parse(json); } catch (e) { return { ok: false, error: "Not a notes file" }; }
    if (!data || data.version !== 1 || !Array.isArray(data.notes)) return { ok: false, error: "Not a notes file" };
    if (!data.notes.every(validNote)) return { ok: false, error: "The file has an invalid note" };
    return { ok: true, notes: data.notes.map(n => ({ id: n.id, text: n.text, created: n.created, updated: n.updated, ...(typeof n.style === "string" && n.style.length <= 50000 ? { style: n.style } : {}), ...(typeof n.title === "string" && /\S/.test(n.title) ? { title: cut(n.title.trim(), 80) } : {}), ...(cleanFormat(n.format) ? { format: cleanFormat(n.format) } : {}), ...(cleanSeal(n.seal) ? { seal: cleanSeal(n.seal) } : {}), ...(n.sg === 1 || n.sg === 2 ? { sg: n.sg } : {}) })) };
  };

  const merge = (existing, incoming) => {
    const byId = new Map(existing.map(n => [n.id, { ...n }]));
    const known = new Set(byId.keys());
    let added = 0, updated = 0;
    for (const n of incoming) {
      const old = byId.get(n.id);
      if (!old) { byId.set(n.id, { ...n }); added++; continue; }
      if (n.updated > old.updated) { byId.set(n.id, { ...n }); if (known.has(n.id)) updated++; }
    }
    return { notes: Array.from(byId.values()).sort((a, b) => b.updated - a.updated), added, updated };
  };

  // a zero width non-joiner (U+200C) belongs behind a space (Convert puts the pair between two readings): any other one is removed when a note is saved
  const cleanText = text => text.replace(/(?<! )\u200C/g, '');
  return { cleanText, title, preview, fold, readingText, matches, exportJSON, parseImport, merge, upgrade, offered };
})();
if (typeof module !== "undefined") module.exports = NotesCore;
