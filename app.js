"use strict";

const KEY = "tallytable.data";          // prefixed: every app on taylordrummond.org shares storage
const MAX_PLAYERS = 12;
const MAX_SCORE = 999999999;
const GROUP_MS = 4000;                  // quick taps on one player count as one entry
const COLORS = [
    "#c0392b", "#e74c6f", "#8e2457", "#8e44ad", "#5b48a2", "#34495e",
    "#1f4e9c", "#2980d9", "#57b8e8", "#0e7c86", "#1abc9c", "#1e7a46",
    "#58b947", "#a4c639", "#f1c40f", "#f39c12", "#e67e22", "#d35400",
    "#7b4f2c", "#b08d57", "#f4a6b8", "#c9b6f2", "#8d99a6", "#222222",
];
const FIRST_COLORS = [0, 7, 11, 15, 3, 9, 16, 1, 12, 6, 18, 14];

// ---- Small helpers ----------------------------------------------------------
const $ = (id) => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (n) => Math.max(-MAX_SCORE, Math.min(MAX_SCORE, Math.trunc(n) || 0));
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(n).toLocaleString();
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Build an element. Text always goes in as text, never as HTML. */
function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (tag === "button") el.type = "button";
    for (const [k, v] of Object.entries(props || {})) {
        if (v === undefined || v === null || v === false) continue;
        if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
        else if (k === "class") el.className = v;
        else if (k === "color") { el.style.setProperty("--c", v); el.style.setProperty("--ink", ink(v)); }
        else if (k in el && k !== "list") el[k] = v;
        else el.setAttribute(k, v);
    }
    el.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
}
function ink(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? "#111111" : "#ffffff";
}
function track(name, params = {}) {
    if (typeof gtag === "function") gtag("event", name, params);
}
const store = {
    get(key, fallback) {
        try { return JSON.parse(localStorage.getItem("tallytable." + key)) ?? fallback; } catch { return fallback; }
    },
    set(key, value) {
        try { localStorage.setItem("tallytable." + key, JSON.stringify(value)); } catch { /* storage blocked */ }
    },
};

// ---- Saved data -------------------------------------------------------------
function newPlayer(i, used = []) {
    const color = FIRST_COLORS.map((n) => COLORS[n]).find((c) => !used.includes(c)) || COLORS[i % COLORS.length];
    return { id: uid(), name: "Player " + (i + 1), color, turn: 0 };
}
function newBoard(name, count = 4, step = 1) {
    const players = [];
    for (let i = 0; i < count; i++) players.push(newPlayer(i, players.map((p) => p.color)));
    return { id: uid(), name, step, lowWins: false, notes: "", players, log: [], past: [] };
}
function freshData() {
    const board = newBoard("Game night");
    return { v: 1, current: board.id, settings: { theme: "system", awake: true, showLast: true }, boards: [board] };
}
function valid(d) {
    return d && d.v === 1 && Array.isArray(d.boards) && d.boards.length > 0 &&
        d.boards.every((b) => Array.isArray(b.players) && b.players.length > 0 && Array.isArray(b.log) && Array.isArray(b.past));
}
function parse(text) {
    try { const d = JSON.parse(text); return valid(d) ? d : null; } catch { return null; }
}
function warn(text) {
    $("warning").textContent = text && text + " (Tap to close.)";
    $("warning").hidden = !text;
}
function load() {
    let main = null, backup = null;
    try {
        main = localStorage.getItem(KEY);
        backup = localStorage.getItem(KEY + ".bak");
    } catch {
        warn("This browser is blocking storage, so scores will be lost when you close it. Turn off private browsing.");
    }
    const data = parse(main) || parse(backup);
    if (data) return data;
    if (main) {
        // Never throw away something we could not read
        try { localStorage.setItem(KEY + ".unreadable", main); } catch { /* full */ }
        warn("Your saved scores could not be read. A copy was kept and a new board was started.");
    }
    return freshData();
}
let data = load();
let lastGood = null;
try { lastGood = localStorage.getItem(KEY); } catch { /* blocked */ }

let saveFailed = false;
/** Written at once after every change, so nothing waits on the app staying open. */
function save() {
    const text = JSON.stringify(data);
    try {
        localStorage.setItem(KEY, text);
        if (saveFailed) warn("");
        saveFailed = false;
        lastGood = text;
    } catch {
        saveFailed = true;
        warn("Could not save! Phone storage may be full. Delete old past games to make room.");
        return;
    }
    try { localStorage.setItem(KEY + ".bak", text); } catch { /* main copy is already saved */ }
}

const board = () => data.boards.find((b) => b.id === data.current) || data.boards[0];
const scoreOf = (log, pid) => log.reduce((sum, e) => (e.p === pid ? sum + e.d : sum), 0);
const playerById = (id) => board().players.find((p) => p.id === id);

function ranking(players, log, lowWins) {
    const rows = players.map((p) => ({ p, score: scoreOf(log, p.id) }));
    rows.sort((a, b) => (lowWins ? a.score - b.score : b.score - a.score));
    rows.forEach((r, i) => { r.place = i && rows[i - 1].score === r.score ? rows[i - 1].place : i + 1; });
    return rows;
}

// ---- Scoring ------------------------------------------------------------------
let group = null;           // {id, until}: the history entry that quick taps add to
let fresh = null;           // {pid, d}: badge shown on the tile just changed
let freshTimer = 0;

function change(pid, delta, grouped = false) {
    const b = board();
    const before = scoreOf(b.log, pid);
    delta = clamp(before + delta) - before;
    if (!delta) return;
    const now = Date.now();
    const last = b.log[b.log.length - 1];
    let shown = delta;
    if (grouped && group && last && last.id === group.id && last.p === pid && now < group.until) {
        last.d += delta;
        last.t = now;
        shown = last.d;
        if (!last.d) b.log.pop();
        group.until = now + GROUP_MS;
    } else {
        const entry = { id: uid(), t: now, p: pid, d: delta };
        b.log.push(entry);
        group = grouped ? { id: entry.id, until: now + GROUP_MS } : null;
    }
    fresh = { pid, d: shown };
    clearTimeout(freshTimer);
    freshTimer = setTimeout(() => { if (!data.settings.showLast) { fresh = null; updateScores(); } }, GROUP_MS);
    if (navigator.vibrate && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate(8);
    save();
    updateScores();
    if (!store.get("scoredOnce", false)) { store.set("scoredOnce", true); track("first_score"); }
}

function undo() {
    const b = board();
    const e = b.log.pop();
    if (!e) return;
    group = null;
    fresh = null;
    save();
    updateScores();
    const name = playerById(e.p)?.name || "Player";
    toast(`Undid ${signed(e.d)} for ${name}`, "Put back", () => {
        if (!b.log.some((x) => x.id === e.id)) b.log.push(e);
        save();
        render();
    });
}

let toastTimer = 0;
function toast(text, action, run) {
    const el = $("toast");
    el.replaceChildren(h("span", null, text));
    if (action) el.append(h("button", { class: "btn", onclick: () => { el.classList.remove("open"); run(); } }, action));
    el.classList.add("open");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("open"), 6000);
}

// ---- Board drawing ------------------------------------------------------------
function columnsFor(n, w, ht) {
    if (w <= ht) return n <= 3 ? 1 : 2;                 // upright: 4 is 2 by 2, 12 is 2 by 6
    return n <= 3 ? n : Math.min(4, Math.ceil(n / 2));  // sideways: at most 4 across
}

function render() {
    const b = board();
    $("title-text").textContent = b.name;
    const main = $("board");
    main.replaceChildren(...b.players.map(tile));
    layout();
    updateScores();
}

function layout() {
    const main = $("board");
    const n = board().players.length;
    const cols = columnsFor(n, main.clientWidth, main.clientHeight);
    main.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    const tiles = [...main.children];
    tiles.forEach((t) => (t.style.gridColumn = ""));
    // A lone last tile spans the whole row
    if (n % cols === 1 && cols > 1) tiles[n - 1].style.gridColumn = "1 / -1";
    tiles.forEach((t) => {
        const turn = Number(t.dataset.turn);
        const side = turn === 90 || turn === 270;
        const face = t.firstChild;
        face.style.width = (side ? t.clientHeight : t.clientWidth) + "px";
        face.style.height = (side ? t.clientWidth : t.clientHeight) + "px";
        face.style.transform = `translate(-50%, -50%) rotate(${turn}deg)`;
    });
    tiles.forEach(fitScore);
}

function fitScore(t) {
    const el = t.querySelector(".score");
    const chars = Math.max(2, el.firstChild.textContent.length);
    const size = Math.min(el.clientHeight * 0.85, (el.clientWidth - 4) / (chars * 0.6), 150);
    el.style.fontSize = Math.max(14, size) + "px";
}

function updateScores() {
    const b = board();
    const scores = b.players.map((p) => scoreOf(b.log, p.id));
    const best = b.lowWins ? Math.min(...scores) : Math.max(...scores);
    const contest = b.log.length > 0 && scores.some((s) => s !== best);
    [...$("board").children].forEach((t, i) => {
        const p = b.players[i];
        const text = scores[i].toLocaleString();
        t.querySelector(".num").textContent = text;
        t.querySelector(".name").textContent = (contest && scores[i] === best ? "★ " : "") + p.name;
        t.querySelector(".score").setAttribute("aria-label", `${p.name}: ${text}. Change score`);
        t.querySelector(".delta").textContent = fresh && fresh.pid === p.id && fresh.d ? signed(fresh.d) : "";
        fitScore(t);
    });
    $("undo").disabled = b.log.length === 0;
}

function tile(p) {
    const step = board().step;
    const score = h("button", { class: "score" }, h("span", { class: "num" }), h("span", { class: "delta" }));
    dial(score, p);
    const el = h("div", { class: "tile", color: p.color },
        h("div", { class: "face" },
            h("button", { class: "name", onclick: () => playerSheet(p.id) }),
            h("button", { class: "step minus", "aria-label": `Take ${step} from ${p.name}`, onclick: () => change(p.id, -board().step, true) }, "−"),
            score,
            h("button", { class: "step plus", "aria-label": `Add ${step} to ${p.name}`, onclick: () => change(p.id, board().step, true) }, "+")));
    el.dataset.turn = p.turn;
    return el;
}

/** Slide up or down on a score to dial a change; a plain tap opens the number pad. */
function dial(el, p) {
    let start = null, amount = 0, dragged = false;
    const travel = (e) => {
        // "up" means up as seen by the player the tile faces
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        return { 0: -dy, 90: dx, 180: dy, 270: -dx }[p.turn];
    };
    el.addEventListener("pointerdown", (e) => {
        if (!e.isPrimary || e.button > 0) return;
        start = { x: e.clientX, y: e.clientY };
        amount = 0;
        dragged = false;
        try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    });
    el.addEventListener("pointermove", (e) => {
        if (!start) return;
        const d = travel(e);
        if (Math.abs(d) > 12) dragged = true;
        if (!dragged) return;
        amount = Math.trunc(d / 18) * board().step;
        el.querySelector(".delta").textContent = amount ? signed(amount) : "±0";
    });
    el.addEventListener("pointerup", () => {
        if (!start) return;
        start = null;
        if (!dragged) return;
        if (amount) change(p.id, amount);
        else updateScores();
    });
    el.addEventListener("pointercancel", () => { start = null; dragged = true; updateScores(); });
    el.addEventListener("click", () => {
        if (!dragged) padSheet(p.id);
        dragged = false;
    });
}

// ---- Sheets -------------------------------------------------------------------
const sheet = $("sheet");
let redraw = null;

function openSheet(title, build) {
    redraw = () => {
        const top = sheet.scrollTop;
        $("sheet-title").textContent = typeof title === "function" ? title() : title;
        $("sheet-body").replaceChildren(...[build()].flat().filter(Boolean));
        sheet.scrollTop = top;
    };
    $("toast").classList.remove("open");
    redraw();
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
    $("sheet-close").focus();
}
function closeSheet() { if (sheet.open) sheet.close(); }
sheet.addEventListener("close", () => { redraw = null; });
sheet.addEventListener("click", (e) => { if (e.target === sheet) closeSheet(); });
$("sheet-close").addEventListener("click", closeSheet);

function commit() { save(); render(); }

function confirmSheet(title, text, yes, run, back) {
    openSheet(title, () => h("div", { class: "stack" },
        h("p", null, text),
        h("button", { class: "btn danger", onclick: run }, yes),
        h("button", { class: "btn", onclick: back }, "Cancel")));
}

function padSheet(pid) {
    const p = playerById(pid);
    if (!p) return;
    let typed = "";
    openSheet(() => `${p.name}: ${scoreOf(board().log, pid).toLocaleString()}`, () => {
        const value = Number(typed || 0);
        const apply = (d) => { change(pid, d); closeSheet(); };
        const press = (digit) => { typed = (typed + digit).replace(/^0+/, "").slice(0, 7); redraw(); };
        const quick = [5, 10, 25, 50].map((n) => h("button", { class: "btn grow", onclick: () => apply(n) }, "+" + n));
        return h("div", { class: "stack" },
            h("div", { class: "row" }, quick),
            h("div", { class: "entry", "aria-live": "polite" }, value.toLocaleString()),
            h("div", { class: "pad" },
                [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => h("button", { class: "btn", onclick: () => press(String(n)) }, String(n))),
                h("button", { class: "btn", "aria-label": "Clear", onclick: () => { typed = ""; redraw(); } }, "C"),
                h("button", { class: "btn", onclick: () => press("0") }, "0"),
                h("button", { class: "btn", "aria-label": "Delete last digit", onclick: () => { typed = typed.slice(0, -1); redraw(); } }, "⌫")),
            h("div", { class: "pair" },
                h("button", { class: "btn", disabled: !value, onclick: () => apply(-value) }, "− Subtract"),
                h("button", { class: "btn primary", disabled: !value, onclick: () => apply(value) }, "+ Add")),
            h("button", { class: "btn", disabled: !typed && value === 0, onclick: () => apply(value - scoreOf(board().log, pid)) }, "Set total to " + value.toLocaleString()));
    });
}

function nameInput(p) {
    return h("input", {
        type: "text", value: p.name, maxLength: 30, "aria-label": "Player name", autocomplete: "off", enterKeyHint: "done",
        onfocus: (e) => { if (/^Player \d+$/.test(e.target.value)) e.target.select(); },
        oninput: (e) => { p.name = e.target.value.trim() || "Player " + (board().players.indexOf(p) + 1); commit(); },
        onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
    });
}
function swatches(p) {
    return h("div", { class: "swatches" }, COLORS.map((c, i) => h("button", {
        class: "swatch" + (p.color === c ? " on" : ""), color: c, "aria-label": "Color " + (i + 1), "aria-pressed": String(p.color === c),
        onclick: () => { p.color = c; commit(); redraw(); },
    })));
}

function removePlayer(p, back) {
    const b = board();
    const go = () => {
        b.players = b.players.filter((x) => x.id !== p.id);
        b.log = b.log.filter((e) => e.p !== p.id);
        group = null;
        commit();
        back();
    };
    if (scoreOf(b.log, p.id) === 0 && !b.log.some((e) => e.p === p.id)) go();
    else confirmSheet("Remove " + p.name + "?", "Their score in the current game will be deleted. Past games are kept.", "Remove", go, back);
}

function playerSheet(pid) {
    const p = playerById(pid);
    if (!p) return;
    openSheet("Player", () => h("div", { class: "stack" },
        h("label", { class: "field" }, "Name", nameInput(p)),
        h("div", { class: "field" }, "Color", swatches(p)),
        h("div", { class: "field" }, "Which way the tile faces",
            h("div", { class: "row" }, [[0, "↑ Me"], [90, "→ Left side"], [180, "↓ Across"], [270, "← Right side"]].map(([turn, label]) =>
                h("button", { class: "btn grow" + (p.turn === turn ? " on" : ""), "aria-pressed": String(p.turn === turn), onclick: () => { p.turn = turn; commit(); redraw(); } }, label)))),
        h("button", { class: "btn", onclick: playersSheet }, "All players…"),
        board().players.length > 1 && h("button", { class: "btn danger", onclick: () => removePlayer(p, closeSheet) }, "Remove player")));
}

function faceAround() {
    const b = board();
    render();
    const tiles = [...$("board").children];
    const width = $("board").clientWidth;
    tiles.forEach((t, i) => {
        const centre = t.offsetLeft - $("board").offsetLeft + t.offsetWidth / 2;
        if (t.offsetWidth > width * 0.7) b.players[i].turn = i === 0 && tiles.length > 1 ? 180 : 0;
        else b.players[i].turn = centre < width / 2 ? 90 : 270;
    });
    commit();
}

function playersSheet() {
    let picking = null;
    openSheet(() => `Players (${board().players.length})`, () => {
        const b = board();
        const move = (i, by) => {
            const [p] = b.players.splice(i, 1);
            b.players.splice(i + by, 0, p);
            commit();
            redraw();
        };
        return [
            h("ul", { class: "list" }, b.players.map((p, i) => h("li", { class: "stack" },
                h("div", { class: "row" },
                    h("button", { class: "swatch", color: p.color, "aria-label": "Change color of " + p.name, onclick: () => { picking = picking === p.id ? null : p.id; redraw(); } }),
                    h("div", { class: "grow namebox" }, nameInput(p)),
                    h("button", { class: "btn", disabled: i === 0, "aria-label": "Move up", onclick: () => move(i, -1) }, "↑"),
                    h("button", { class: "btn", disabled: i === b.players.length - 1, "aria-label": "Move down", onclick: () => move(i, 1) }, "↓"),
                    h("button", { class: "btn danger", disabled: b.players.length === 1, "aria-label": "Remove " + p.name, onclick: () => removePlayer(p, playersSheet) }, "✕")),
                picking === p.id && swatches(p)))),
            h("div", { class: "stack", style: "margin-top:12px" },
                h("button", {
                    class: "btn primary", disabled: b.players.length >= MAX_PLAYERS,
                    onclick: () => {
                        const n = b.players.length;
                        const p = newPlayer(n, b.players.map((x) => x.color));
                        let k = n + 1;
                        while (b.players.some((x) => x.name === "Player " + k)) k++;
                        if (b.players.some((x) => x.name === p.name)) p.name = "Player " + k;
                        b.players.push(p);
                        commit();
                        redraw();
                    },
                }, b.players.length >= MAX_PLAYERS ? "12 players is the most" : "+ Add player"),
                h("div", { class: "pair" },
                    h("button", { class: "btn", onclick: () => { faceAround(); closeSheet(); toast("Tiles turned"); } }, "Face around table"),
                    h("button", { class: "btn", onclick: () => { b.players.forEach((p) => (p.turn = 0)); commit(); closeSheet(); } }, "All face me"))),
        ];
    });
}

function standings(players, log, lowWins) {
    return h("ul", { class: "list" }, ranking(players, log, lowWins).map((r) => h("li", { class: "row" },
        h("span", null, r.place + "."),
        h("span", { class: "grow" }, h("span", { class: "chip", color: r.p.color }, r.p.name)),
        h("strong", null, r.score.toLocaleString()))));
}
function winners(players, log, lowWins) {
    const top = ranking(players, log, lowWins).filter((r) => r.place === 1);
    return top.length === players.length && players.length > 1 ? "Tie" : top.map((r) => r.p.name).join(" & ");
}

/** Keep the current game in Past games and clear the board. */
function archive(b) {
    if (!b.log.length) return null;
    const game = { id: uid(), t: Date.now(), lowWins: b.lowWins, players: b.players.map((p) => ({ ...p })), log: b.log };
    b.past.unshift(game);
    b.past.length = Math.min(b.past.length, 200);
    b.log = [];
    return game;
}
function reopen(b, game) {
    b.past = b.past.filter((g) => g.id !== game.id);
    archive(b);
    b.players = game.players.map((p) => ({ ...p }));
    b.log = game.log;
    b.lowWins = game.lowWins;
    group = null;
    fresh = null;
    commit();
}

function newGameSheet() {
    const b = board();
    openSheet("New game", () => {
        if (!b.log.length) return h("p", null, "The board is already clear. All scores are 0.");
        return h("div", { class: "stack" },
            standings(b.players, b.log, b.lowWins),
            h("p", { class: "muted" }, "This game is saved in Past games. Players stay; scores go back to 0."),
            h("button", {
                class: "btn primary", onclick: () => {
                    const game = archive(b);
                    group = null;
                    fresh = null;
                    commit();
                    closeSheet();
                    track("game_finished", { players: b.players.length });
                    // only offer to undo while the new game is still untouched
                    toast("Game saved", "Undo", () => { if (b.log.length) toast("Reopen it from Past games"); else reopen(b, game); });
                },
            }, "Save and start new game"),
            h("button", { class: "btn", onclick: closeSheet }, "Keep playing"));
    });
}

function historySheet() {
    openSheet("This game", () => {
        const b = board();
        if (!b.log.length) return h("p", null, "No scores yet.");
        const totals = {};
        const rows = b.log.map((e) => {
            totals[e.p] = (totals[e.p] || 0) + e.d;
            return { e, total: totals[e.p] };
        }).reverse();
        return [standings(b.players, b.log, b.lowWins), h("h2", { style: "margin:16px 0 4px" }, "Every score"), h("ul", { class: "list" }, rows.map(({ e, total }) => {
            const p = playerById(e.p);
            return h("li", { class: "row" },
                h("div", { class: "grow" },
                    h("span", { class: "chip", color: p.color }, p.name), " ",
                    h("strong", null, signed(e.d)), " → " + total.toLocaleString(),
                    h("div", { class: "muted" }, when(e.t))),
                h("button", { class: "btn danger", "aria-label": `Remove ${signed(e.d)} for ${p.name}`, onclick: () => { b.log = b.log.filter((x) => x.id !== e.id); group = null; fresh = null; commit(); redraw(); } }, "✕"));
        }))];
    });
}

function pastSheet() {
    openSheet("Past games", () => {
        const b = board();
        if (!b.past.length) return h("p", null, "Finished games for this scoreboard show up here. Choose New game in the menu to finish one.");
        return h("ul", { class: "list" }, b.past.map((g) => h("li", { class: "stack" },
            h("div", null, h("strong", null, "🏆 " + winners(g.players, g.log, g.lowWins)), h("div", { class: "muted" }, when(g.t))),
            h("div", null, ranking(g.players, g.log, g.lowWins).map((r) => h("span", { class: "chip", color: r.p.color }, `${r.p.name} ${r.score.toLocaleString()}`))),
            h("div", { class: "row" },
                h("button", { class: "btn", onclick: () => { reopen(b, g); closeSheet(); } }, "Reopen"),
                h("button", { class: "btn danger", onclick: () => confirmSheet("Delete this game?", "It cannot be brought back.", "Delete", () => { b.past = b.past.filter((x) => x.id !== g.id); commit(); pastSheet(); }, pastSheet) }, "Delete")))));
    });
}

function switchTo(id) {
    data.current = id;
    group = null;
    fresh = null;
    commit();
}

function boardsSheet() {
    openSheet("Scoreboards", () => h("div", { class: "stack" },
        h("p", { class: "muted" }, "Each scoreboard keeps its own players, scores and past games."),
        h("ul", { class: "list" }, data.boards.map((b) => h("li", { class: "stack" },
            h("button", { class: "btn" + (b.id === data.current ? " on" : ""), "aria-current": b.id === data.current ? "true" : false, onclick: () => { switchTo(b.id); closeSheet(); } }, b.name),
            h("div", null, b.players.map((p) => h("span", { class: "chip", color: p.color }, `${p.name} ${scoreOf(b.log, p.id).toLocaleString()}`)))))),
        h("button", {
            class: "btn primary", onclick: () => {
                const cur = board();
                const b = newBoard("Scoreboard " + (data.boards.length + 1), cur.players.length, 1);
                b.players = cur.players.map((p) => ({ ...p, id: uid() }));
                data.boards.push(b);
                switchTo(b.id);
                setupSheet();
            },
        }, "+ New scoreboard")));
}

function setupSheet() {
    openSheet("Game setup", () => {
        const b = board();
        return h("div", { class: "stack" },
            h("label", { class: "field" }, "Scoreboard name", h("input", { type: "text", value: b.name, maxLength: 40, autocomplete: "off", oninput: (e) => { b.name = e.target.value.trim() || "Scoreboard"; save(); $("title-text").textContent = b.name; } })),
            h("label", { class: "field" }, "Points per tap of + or −", h("input", { type: "text", inputMode: "numeric", value: String(b.step), maxLength: 6, onchange: (e) => { b.step = Math.max(1, clamp(Math.abs(Number(e.target.value.replace(/\D/g, ""))))); e.target.value = b.step; commit(); }, oninput: (e) => { const n = parseInt(e.target.value, 10); if (n > 0) { b.step = n; commit(); } } })),
            h("label", { class: "field" }, "Who wins", h("select", { onchange: (e) => { b.lowWins = e.target.value === "low"; commit(); } },
                h("option", { value: "high", selected: !b.lowWins }, "Highest score"),
                h("option", { value: "low", selected: b.lowWins }, "Lowest score (golf, hearts)"))),
            h("label", { class: "field" }, "Notes (house rules, etc.)", h("textarea", { value: b.notes, maxLength: 2000, oninput: (e) => { b.notes = e.target.value; save(); } })),
            data.boards.length > 1 && h("button", {
                class: "btn danger", onclick: () => confirmSheet("Delete " + b.name + "?", "Its players, scores and past games will be gone for good.", "Delete scoreboard", () => {
                    data.boards = data.boards.filter((x) => x.id !== b.id);
                    switchTo(data.boards[0].id);
                    boardsSheet();
                }, setupSheet),
            }, "Delete this scoreboard"));
    });
}

let installPrompt = null;
const installed = () => navigator.standalone || matchMedia("(display-mode: standalone)").matches;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installPrompt = e;
    redraw?.();
});
window.addEventListener("appinstalled", () => {
    installPrompt = null;
    track("app_installed");
    redraw?.();
});

function installSheet() {
    openSheet("Install on your phone", () => h("div", { class: "stack" },
        h("p", null, isIOS ? "On iPhone or iPad:" : "On Android:"),
        h("ol", null, (isIOS
            ? ["Open this page in Safari.", "Tap the Share button (a square with an arrow pointing up).", "Scroll down and tap Add to Home Screen.", "Tap Add."]
            : ["Open this page in Chrome.", "Tap the ⋮ menu at the top right.", "Tap Add to Home screen, then Install."]).map((s) => h("li", null, s))),
        h("p", { class: "muted" }, "The installed app keeps its own scores, so install first, then start your game.")));
}

function menuSheet() {
    openSheet("Menu", () => h("div", { class: "stack" },
        h("button", { class: "btn primary", onclick: newGameSheet }, "New game"),
        h("button", { class: "btn", onclick: playersSheet }, "Players"),
        h("button", { class: "btn", onclick: historySheet }, "Score history"),
        h("button", { class: "btn", onclick: pastSheet }, "Past games"),
        h("button", { class: "btn", onclick: setupSheet }, "Game setup"),
        h("button", { class: "btn", onclick: boardsSheet }, "Scoreboards"),
        h("button", { class: "btn", onclick: settingsSheet }, "Settings & about"),
        !installed() && h("button", {
            class: "btn", onclick: async () => {
                if (!installPrompt) return installSheet();
                const prompt = installPrompt;
                installPrompt = null;
                closeSheet();
                await prompt.prompt();
            },
        }, "Install app")));
}

function settingsSheet() {
    const s = data.settings;
    const check = (label, key) => h("label", { class: "check" }, h("input", {
        type: "checkbox", checked: s[key], onchange: (e) => { s[key] = e.target.checked; save(); applySettings(); },
    }), label);
    openSheet("Settings & about", () => h("div", { class: "stack" },
        h("label", { class: "field" }, "Appearance", h("select", { onchange: (e) => { s.theme = e.target.value; save(); applySettings(); } },
            [["system", "Match my phone"], ["light", "Light"], ["dark", "Dark"]].map(([v, t]) => h("option", { value: v, selected: s.theme === v }, t)))),
        check("Keep the screen on while playing", "awake"),
        check("Keep showing the last score change", "showLast"),
        h("h2", null, "How to score"),
        h("p", null, "Tap + or −. Slide up or down on a score to add or take several. Tap a score to type a number. Tap a name to change its color or turn its tile."),
        h("p", { class: "muted" }, "Scores save on this phone as you go and work without internet."),
        h("p", { class: "muted" }, "Privacy. Tally Table uses Google Analytics to count visits and see which features get used, so the app can be improved. You don't need an account, and nothing you type into the app is collected. Your data will never be sold or given away."),
        h("a", { class: "btn", href: "https://buymeacoffee.com/taylordrummond", target: "_blank", rel: "noopener", onclick: () => { track("support_click", { source: "about" }); supportDismiss("acted"); } }, "♥ Support")));
}

// ---- Settings, screen lock --------------------------------------------------
let wakeLock = null;
async function keepAwake() {
    try {
        if (data.settings.awake && document.visibilityState === "visible") {
            if (!wakeLock && navigator.wakeLock) {
                wakeLock = await navigator.wakeLock.request("screen");
                wakeLock.addEventListener("release", () => (wakeLock = null));
            }
        } else if (wakeLock) {
            await wakeLock.release();
        }
    } catch { /* battery saver or unsupported: fine */ }
}
function applySettings() {
    const theme = data.settings.theme;
    if (theme === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.querySelector('meta[name="theme-color"]').content = dark ? "#0d1a15" : "#f4efe4";
    updateScores();
    keepAwake();
}

// ---- Support callout ----------------------------------------------------------
const SUPPORT_DAY_MS = 20 * 60 * 60 * 1000;
const supportCallout = $("support-callout");
const supportLink = $("support");

function trackSupportUsage() {
    if (store.get("supportDismissedForever", false) || store.get("supportActed", false)) return;
    const visits = store.get("supportVisits", 0) + 1;
    store.set("supportVisits", visits);
    let days = store.get("supportDaysUsed", 0);
    const today = new Date().toISOString().slice(0, 10);
    if (store.get("supportLastDayUsed", "") !== today) {
        days += 1;
        store.set("supportDaysUsed", days);
        store.set("supportLastDayUsed", today);
    }
    if (store.get("supportMaybeLaterCount", 0) >= 5) return;
    const lastShown = store.get("supportLastShown", 0);
    const due = lastShown === 0 ? visits >= 10 || days >= 3 : Date.now() - lastShown >= 24 * SUPPORT_DAY_MS;
    if (due) setTimeout(showSupportCallout, 1500);
}
function showSupportCallout() {
    if (sheet.open) return;
    supportCallout.classList.add("open");
    store.set("supportLastShown", Date.now());
    track("support_callout_shown");
    setTimeout(() => document.addEventListener("click", supportOutsideClick), 0);
}
function supportOutsideClick(e) {
    if (supportCallout.contains(e.target) || supportLink.contains(e.target)) return;
    supportCallout.classList.remove("open");
    document.removeEventListener("click", supportOutsideClick);
}
function supportDismiss(mode) {
    supportCallout.classList.remove("open");
    document.removeEventListener("click", supportOutsideClick);
    if (mode === "forever") store.set("supportDismissedForever", true);
    else if (mode === "later") store.set("supportMaybeLaterCount", store.get("supportMaybeLaterCount", 0) + 1);
    else if (mode === "acted") store.set("supportActed", true);
    if (mode === "forever" || mode === "later") track("support_callout_dismiss", { choice: mode });
}
supportLink.addEventListener("click", () => { track("support_click", { source: "heart" }); supportDismiss("acted"); });
supportCallout.querySelector('[data-support="acted"]').addEventListener("click", () => track("support_click", { source: "callout" }));
supportCallout.querySelectorAll("[data-support]").forEach((el) => el.addEventListener("click", () => supportDismiss(el.dataset.support)));

// ---- Start --------------------------------------------------------------------
$("undo").addEventListener("click", undo);
$("warning").addEventListener("click", () => warn(""));
$("menu").addEventListener("click", menuSheet);
$("title").addEventListener("click", boardsSheet);
new ResizeObserver(() => layout()).observe($("board"));
document.addEventListener("visibilitychange", keepAwake);
document.addEventListener("pointerdown", keepAwake);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applySettings);
// The same app open twice: follow whatever was saved last instead of overwriting it
window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    const next = parse(e.newValue);
    if (!next || e.newValue === lastGood) return;
    lastGood = e.newValue;
    data = next;
    group = null;
    fresh = null;
    closeSheet();
    applySettings();
    render();
});

render();
applySettings();
save();
trackSupportUsage();
// Ask the browser not to clear our saved scores when space runs low
navigator.storage?.persist?.().catch(() => {});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
}
