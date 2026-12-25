// Browser tests on Android (Chromium) and iPhone (WebKit) screen sizes.
// Run: npm install, npx playwright install chromium webkit, npm test
const { chromium, webkit, devices } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const shots = path.join(root, "test-shots");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]);
    if (p.endsWith("/")) p += "index.html";
    fs.readFile(path.join(root, p), (err, body) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { "Content-Type": types[path.extname(p)] || "text/plain" });
        res.end(body);
    });
});

let failures = 0, checks = 0;
const ok = (cond, what) => { checks++; if (!cond) { failures++; console.log("  FAIL " + what); } };

const phones = [
    ["android-small", chromium, { userAgent: devices["Pixel 7"].userAgent, viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
    ["pixel-7", chromium, devices["Pixel 7"]],
    ["android-landscape", chromium, devices["Pixel 7 landscape"]],
    ["iphone-se-safari", webkit, devices["iPhone SE"]],
    ["iphone-14", webkit, devices["iPhone 14"]],
    ["iphone-14-landscape", webkit, devices["iPhone 14 landscape"]],
    ["tiny-320", webkit, { userAgent: devices["iPhone SE"].userAgent, viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
];

const total = (page, i) => page.locator(".num").nth(i).textContent();
const menu = async (page, item) => { await page.click("#menu"); await page.getByRole("button", { name: item, exact: true }).click(); };

/** Points along the ring for turning dot i by a number of degrees. */
async function path_(page, i, degrees) {
    const ring = await page.locator("#ring").boundingBox();
    const dot = await page.locator(".dot").nth(i).boundingBox();
    const cx = ring.x + ring.width / 2, cy = ring.y + ring.height / 2;
    const x = dot.x + dot.width / 2 - cx, y = dot.y + dot.height / 2 - cy;
    const r = Math.hypot(x, y), from = Math.atan2(y, x), steps = Math.ceil(Math.abs(degrees) / 12);
    return Array.from({ length: steps + 1 }, (_, k) => {
        const a = from + (degrees * k / steps) * Math.PI / 180;
        return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
    });
}
async function turn(page, i, degrees, release = true) {
    const pts = await path_(page, i, degrees);
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
    if (release) await page.mouse.up();
}

/** Every card and dot must be on screen, apart from each other, big enough and tappable. */
async function boardProblems(page) {
    return page.evaluate(() => {
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push("sideways scroll");
        const board = document.querySelector("#board").getBoundingClientRect();
        const boxes = [...document.querySelectorAll(".card, .dot")].map((e) => ({ e, r: e.getBoundingClientRect(), dot: e.classList.contains("dot") }));
        boxes.forEach(({ e, r, dot }, i) => {
            const label = (dot ? "dot " : "card ") + e.getAttribute("aria-label").split(/[:']/)[0];
            if (r.left < board.left - 2 || r.top < board.top - 2 || r.right > board.right + 2 || r.bottom > board.bottom + 2) out.push(label + " off board");
            if (Math.min(r.width, r.height) < (dot ? 39.5 : 44)) out.push(`${label} small ${Math.round(r.width)}x${Math.round(r.height)}`);
            if (!e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) out.push(label + " covered");
            boxes.slice(i + 1).forEach((o) => {
                if (dot && o.dot) {
                    if (Math.hypot(r.x - o.r.x, r.y - o.r.y) < r.width - 0.5) out.push(label + " overlaps a dot");
                } else if (r.left < o.r.right - 1 && o.r.left < r.right - 1 && r.top < o.r.bottom - 1 && o.r.top < r.bottom - 1) out.push(label + " overlaps a " + (o.dot ? "dot" : "card"));
            });
            if (!dot) {
                const s = e.querySelector(".score"), n = s.firstChild;
                if (n.offsetWidth > s.clientWidth + 2 || parseFloat(getComputedStyle(s).fontSize) > s.clientHeight + 2) out.push(label + " number does not fit");
            }
        });
        const hub = document.querySelector("#hub"), big = hub.firstChild;
        if (big.offsetWidth > hub.clientWidth + 2) out.push("middle number does not fit");
        return out;
    });
}

async function setPlayers(page, count) {
    await menu(page, "Players");
    const rows = () => page.locator("#sheet-body .list > li").count();
    while (await rows() < count) await page.getByRole("button", { name: "+ Add player" }).click();
    while (await rows() > count) await page.locator('#sheet-body [aria-label^="Remove "]').last().click();
    await page.click("#sheet-close");
}

async function run(label, engine, options, base) {
    console.log(label);
    const browser = await engine.launch();
    const context = await browser.newContext(options);
    await context.route(/googletagmanager|google-analytics/, (r) => r.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|googletagmanager/i.test(m.text())) errors.push(m.text()); });
    await page.goto(base);
    ok(await page.locator(".card").count() === 4, "starts with 4 players");

    // the install offer on phones: visible, fits, explains itself, stays away once closed
    ok(await page.locator("#install-bar").isVisible(), "install bar shows on a phone");
    for (let n of [12, 4]) {
        await setPlayers(page, n);
        const bad = await boardProblems(page);
        ok(!bad.length, `${n} players with install bar: ${bad.slice(0, 4).join("; ")}`);
    }
    await page.screenshot({ path: path.join(shots, `${label}-install-bar.png`) });
    await page.getByRole("button", { name: "Show me how" }).click();
    const help = await page.locator(".steps").textContent();
    ok(engine === webkit ? /Safari/.test(help) && /Add to Home Screen/.test(help) : /Chrome/.test(help), "install steps suit the phone: " + help);
    await page.screenshot({ path: path.join(shots, `${label}-install-help.png`) });
    await page.click("#sheet-close");
    if (engine === chromium) {
        // what Chrome sends when it is ready to install
        await page.evaluate(() => {
            const e = new Event("beforeinstallprompt");
            e.prompt = async () => { window.prompted = true; };
            window.dispatchEvent(e);
        });
        await page.getByRole("button", { name: "Install", exact: true }).click();
        ok(await page.evaluate(() => window.prompted === true), "Install button opens the browser's prompt");
    }
    await page.click("#install-close");
    await page.reload();
    ok(!(await page.locator("#install-bar").isVisible()), "install bar stays closed");

    // turning dots, grouping, undo, put back
    await turn(page, 0, 95);
    await turn(page, 1, -35);
    ok(await total(page, 0) === "3" && await total(page, 1) === "-1", `ring adds and takes: ${await total(page, 0)} ${await total(page, 1)}`);
    ok(!(await page.locator("#sheet").isVisible()), "turning does not open the pad");
    await turn(page, 1, -35);
    ok(await page.evaluate(() => JSON.parse(localStorage["tallytable.data"]).boards[0].log.length) === 2, "quick turns of one dot group into one entry");
    await page.click("#undo");
    ok(await total(page, 1) === "0", "undo");
    await page.getByRole("button", { name: "Put back" }).click();
    ok(await total(page, 1) === "-2", "put back");

    await turn(page, 2, 30 * 30 + 5);
    ok(await total(page, 2) === "30", "more than two laps, got " + await total(page, 2));
    await turn(page, 2, -30 * 25 - 5);
    ok(await total(page, 2) === "5", "back the other way, got " + await total(page, 2));
    await turn(page, 3, 20);
    ok(await total(page, 3) === "0" && !(await page.locator("#sheet").isVisible()), "a small wobble changes nothing");
    await turn(page, 3, 215, false);
    ok((await page.locator("#hub strong").textContent()) === "+7", "amount shows in the middle while turning");
    await page.screenshot({ path: path.join(shots, `${label}-turning.png`) });
    await page.mouse.up();
    ok(await total(page, 3) === "7", "release adds it");

    // a cancelled touch changes nothing
    await turn(page, 3, 90, false);
    await page.locator(".dot").nth(3).dispatchEvent("pointercancel", { pointerId: 1 });
    await page.mouse.up();
    ok(await total(page, 3) === "7", "cancel adds nothing, got " + await total(page, 3));
    await page.locator(".dot").nth(3).focus();
    await page.keyboard.press("ArrowRight");
    ok(await total(page, 3) === "8", "arrow key");

    // a real finger (Android): the page must not scroll or cancel the drag
    if (engine === chromium) {
        const cdp = await context.newCDPSession(page);
        const pts = await path_(page, 0, -95);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pts[0]] });
        for (const p of pts.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [p] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        // tap another dot straight away: it must open the pad, with nothing typed by the same tap
        await page.locator(".dot").nth(1).tap();
        ok(await page.locator("#sheet").isVisible() && (await page.locator(".entry").textContent()) === "0", "tap right after a finger drag");
        await page.click("#sheet-close");
        ok(await total(page, 0) === "0", "touch drag, got " + await total(page, 0));
    }

    // number pad, from a dot and from a card
    await page.locator(".dot").nth(2).tap();
    for (const d of "125") await page.locator(".pad").getByRole("button", { name: d, exact: true }).click();
    await page.getByRole("button", { name: "+ Add" }).click();
    ok(await total(page, 2) === "130", "pad add");
    await page.locator(".card").nth(2).tap();
    for (const d of "40") await page.locator(".pad").getByRole("button", { name: d, exact: true }).click();
    await page.getByRole("button", { name: "− Subtract" }).click();
    ok(await total(page, 2) === "90", "pad subtract");
    await page.locator(".card").nth(2).tap();
    await page.locator(".pad").getByRole("button", { name: "7", exact: true }).click();
    await page.getByRole("button", { name: "Set total to 7" }).click();
    ok(await total(page, 2) === "7", "pad set total");

    // names survive as plain text; refresh keeps everything
    await page.locator(".card").first().tap();
    await page.getByRole("button", { name: "Name, color and direction…" }).click();
    await page.getByRole("textbox", { name: "Player name" }).fill('<img src=x> Bartholomew');
    await page.click("#sheet-close");
    ok(await page.locator("#board img").count() === 0, "name not treated as HTML");
    const before = await page.locator(".num").allTextContents();
    await page.reload();
    ok(JSON.stringify(await page.locator(".num").allTextContents()) === JSON.stringify(before), "scores survive refresh");
    ok((await page.locator(".name").first().textContent()).includes("Bartholomew"), "name survives refresh");

    // a damaged main copy falls back to the backup
    await page.evaluate(() => localStorage.setItem("tallytable.data", "{broken"));
    await page.reload();
    ok(JSON.stringify(await page.locator(".num").allTextContents()) === JSON.stringify(before), "backup copy recovers scores");

    // unreadable data: tell the user and keep a copy
    await page.evaluate(() => { localStorage.setItem("tallytable.data", "junk"); localStorage.setItem("tallytable.data.bak", "junk"); });
    await page.reload();
    ok(await page.locator("#warning").isVisible(), "warns about unreadable data");
    ok(await page.evaluate(() => localStorage["tallytable.data.unreadable"]) === "junk", "keeps a copy of unreadable data");
    await page.click("#warning");
    ok(!(await page.locator("#warning").isVisible()), "warning closes");

    // every player count lays out cleanly, also with every tile turned
    for (let n = 1; n <= 12; n++) {
        await setPlayers(page, n);
        let bad = await boardProblems(page);
        ok(!bad.length, `${n} players: ${bad.slice(0, 4).join("; ")}`);
        if ([2, 4, 6, 8, 12].includes(n)) {
            await menu(page, "Players");
            await page.getByRole("button", { name: "Face around table" }).click();
            bad = await boardProblems(page);
            ok(!bad.length, `${n} players turned: ${bad.slice(0, 4).join("; ")}`);
            if (n === 12 || n === 4) await page.screenshot({ path: path.join(shots, `${label}-${n}-turned.png`) });
            await menu(page, "Players");
            await page.getByRole("button", { name: "All face me" }).click();
        }
    }
    await menu(page, "Players");
    ok(await page.getByRole("button", { name: "12 players is the most" }).isDisabled(), "no 13th player");
    await page.screenshot({ path: path.join(shots, `${label}-players.png`) });
    await page.click("#sheet-close");

    // huge scores still fit
    for (const i of [0, 11]) {
        await page.locator(".card").nth(i).tap();
        for (const d of "9999999") await page.locator(".pad").getByRole("button", { name: d, exact: true }).click();
        await page.getByRole("button", { name: "− Subtract" }).click();
    }
    let bad = await boardProblems(page);
    ok(!bad.length, "big numbers: " + bad.join("; "));
    await page.screenshot({ path: path.join(shots, `${label}-12.png`) });

    // history, delete one entry, new game, undo, past games, reopen
    await menu(page, "Score history");
    const entries = () => page.evaluate(() => JSON.parse(localStorage["tallytable.data"]).boards[0].log.length);
    const n0 = await entries();
    await page.locator('#sheet-body [aria-label^="Remove "]').first().click();
    ok(await entries() === n0 - 1, "history delete");
    await page.click("#sheet-close");
    const scores = await page.locator(".num").allTextContents();
    await menu(page, "New game");
    await page.getByRole("button", { name: "Save and start new game" }).click();
    ok((await page.locator(".num").allTextContents()).every((s) => s === "0"), "new game zeroes");
    await page.locator("#toast").getByRole("button", { name: "Undo" }).click();
    ok(JSON.stringify(await page.locator(".num").allTextContents()) === JSON.stringify(scores), "undo new game");
    await menu(page, "New game");
    await page.getByRole("button", { name: "Save and start new game" }).click();
    await menu(page, "Past games");
    await page.getByRole("button", { name: "Reopen" }).click();
    ok(JSON.stringify(await page.locator(".num").allTextContents()) === JSON.stringify(scores), "reopen past game");

    // second scoreboard keeps the first one's scores; step and lowest-wins
    await menu(page, "Scoreboards");
    await page.getByRole("button", { name: "+ New scoreboard" }).click();
    await page.getByLabel("Points for each notch around the circle").fill("5");
    await page.getByLabel("Who wins").selectOption("low");
    await page.click("#sheet-close");
    await turn(page, 0, 35);
    ok(await total(page, 0) === "5", "custom step");
    ok((await page.locator(".name").first().textContent()).indexOf("★") === -1, "lowest wins: higher score has no star");
    await page.click("#title");
    await page.getByRole("button", { name: "Game night" }).click();
    ok(JSON.stringify(await page.locator(".num").allTextContents()) === JSON.stringify(scores), "first scoreboard intact");

    // themes
    await menu(page, "Settings & about");
    await page.getByLabel("Appearance").selectOption("dark");
    await page.screenshot({ path: path.join(shots, `${label}-settings-dark.png`) });
    await page.click("#sheet-close");
    await page.locator(".card").first().tap();
    await page.screenshot({ path: path.join(shots, `${label}-pad-dark.png`) });
    await page.click("#sheet-close");
    await menu(page, "Settings & about");
    await page.getByLabel("Appearance").selectOption("light");
    await page.click("#sheet-close");
    await setPlayers(page, 12);
    await page.screenshot({ path: path.join(shots, `${label}-12-light.png`) });

    // support callout on the 10th visit
    await page.evaluate(() => localStorage.setItem("tallytable.supportVisits", "9"));
    await page.reload();
    await page.locator("#support-callout.open").waitFor({ timeout: 4000 });
    const box = await page.locator("#support-callout").boundingBox();
    ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, "callout on screen");
    await page.screenshot({ path: path.join(shots, `${label}-callout.png`) });
    await page.getByRole("button", { name: "Maybe later" }).click();
    ok(!(await page.locator("#support-callout").isVisible()), "callout dismisses");

    // offline: reload with the server gone
    if (engine === chromium) {
        await page.evaluate(() => navigator.serviceWorker.ready);
        await context.setOffline(true);
        await page.reload();
        ok(await page.locator(".card").count() === 12, "works offline");
        await context.setOffline(false);
        const cdp = await context.newCDPSession(page);
        const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
        ok(installabilityErrors.every((e) => e.errorId === "in-incognito"), "installable: " + JSON.stringify(installabilityErrors));
    }
    ok(!errors.length, "no script errors: " + errors.join(" | "));
    await browser.close();
}

(async () => {
    fs.mkdirSync(shots, { recursive: true });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://localhost:${server.address().port}/`;
    for (const [label, engine, options] of phones) {
        try { await run(label, engine, options, base); }
        catch (e) { failures++; console.log("  CRASH " + e.stack.split("\n").slice(0, 8).join("\n  ")); }
    }
    server.close();
    console.log(`${checks} checks, ${failures} failures`);
    process.exit(failures ? 1 : 0);
})();
