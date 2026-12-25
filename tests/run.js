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
    ["android-small", chromium, { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
    ["pixel-7", chromium, devices["Pixel 7"]],
    ["android-landscape", chromium, devices["Pixel 7 landscape"]],
    ["iphone-se-safari", webkit, devices["iPhone SE"]],
    ["iphone-14", webkit, devices["iPhone 14"]],
    ["iphone-14-landscape", webkit, devices["iPhone 14 landscape"]],
    ["tiny-320", webkit, { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
];

const total = (page, i) => page.locator(".num").nth(i).textContent();
const menu = async (page, item) => { await page.click("#menu"); await page.getByRole("button", { name: item, exact: true }).click(); };

/** Every control on every tile must be visible, unclipped, unshared and big enough. */
async function tileProblems(page) {
    return page.evaluate(() => {
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push("sideways scroll");
        document.querySelectorAll(".tile").forEach((t, i) => {
            const r = t.getBoundingClientRect();
            if (r.bottom > innerHeight + 1 || r.right > innerWidth + 1) out.push(`tile ${i + 1} off screen`);
            for (const sel of [".name", ".minus", ".plus", ".score"]) {
                const e = t.querySelector(sel), b = e.getBoundingClientRect();
                if (b.left < r.left - 1 || b.top < r.top - 1 || b.right > r.right + 1 || b.bottom > r.bottom + 1) out.push(`tile ${i + 1} ${sel} clipped`);
                const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
                if (!e.contains(hit)) out.push(`tile ${i + 1} ${sel} covered`);
                const min = sel === ".name" ? 26 : sel === ".score" ? 28 : 40;
                if (Math.min(b.width, b.height) < min) out.push(`tile ${i + 1} ${sel} small ${Math.round(b.width)}x${Math.round(b.height)}`);
            }
            const s = t.querySelector(".score");
            const range = document.createRange();
            range.selectNodeContents(s.querySelector(".num"));
            const n = range.getBoundingClientRect(), sb = s.getBoundingClientRect();
            if (n.width > sb.width + 2 && n.height > sb.height + 2) out.push(`tile ${i + 1} number overflows`);
        });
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
    ok(await page.locator(".tile").count() === 4, "starts with 4 players");

    // tapping, grouping, undo, put back
    const plus = page.locator(".plus"), minus = page.locator(".minus");
    for (let k = 0; k < 3; k++) await plus.first().tap();
    await minus.nth(1).tap();
    ok(await total(page, 0) === "3" && await total(page, 1) === "-1", "tap + and -");
    ok(await page.evaluate(() => JSON.parse(localStorage["tallytable.data"]).boards[0].log.length) === 2, "quick taps group into one entry");
    await page.click("#undo");
    ok(await total(page, 1) === "0", "undo");
    await page.getByRole("button", { name: "Put back" }).click();
    ok(await total(page, 1) === "-1", "put back");

    // number pad
    await page.locator(".score").nth(2).tap();
    for (const d of "125") await page.locator(".pad").getByRole("button", { name: d, exact: true }).click();
    await page.getByRole("button", { name: "+ Add" }).click();
    ok(await total(page, 2) === "125", "pad add");
    await page.locator(".score").nth(2).tap();
    for (const d of "40") await page.locator(".pad").getByRole("button", { name: d, exact: true }).click();
    await page.getByRole("button", { name: "− Subtract" }).click();
    ok(await total(page, 2) === "85", "pad subtract");
    await page.locator(".score").nth(2).tap();
    await page.locator(".pad").getByRole("button", { name: "7", exact: true }).click();
    await page.getByRole("button", { name: "Set total to 7" }).click();
    ok(await total(page, 2) === "7", "pad set total");

    // slide on a score, both directions, including a turned tile
    const slide = async (i, dx, dy) => {
        const b = await page.locator(".score").nth(i).boundingBox();
        const x = b.x + b.width / 2, y = b.y + b.height / 2;
        await page.mouse.move(x, y); await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, { steps: 8 }); await page.mouse.up();
    };
    await slide(3, 0, -95);
    ok(await total(page, 3) === "5", "slide up adds 5, got " + await total(page, 3));
    ok(!(await page.locator("#sheet").isVisible()), "slide does not open pad");
    await slide(3, 0, 59);
    ok(await total(page, 3) === "2", "slide down takes 3, got " + await total(page, 3));
    await page.locator(".name").nth(3).tap();
    await page.getByRole("button", { name: "→ Left side" }).click();
    await page.click("#sheet-close");
    await slide(3, 59, 0);
    ok(await total(page, 3) === "5", "slide on turned tile follows the player, got " + await total(page, 3));

    // names survive as plain text; refresh keeps everything
    await page.locator(".name").first().tap();
    await page.getByRole("textbox", { name: "Player name" }).fill('<img src=x> Bartholomew');
    await page.click("#sheet-close");
    ok(await page.locator(".tile img").count() === 0, "name not treated as HTML");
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
        let bad = await tileProblems(page);
        ok(!bad.length, `${n} players: ${bad.slice(0, 4).join("; ")}`);
        if ([2, 4, 6, 8, 12].includes(n)) {
            await menu(page, "Players");
            await page.getByRole("button", { name: "Face around table" }).click();
            bad = await tileProblems(page);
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
        await page.locator(".score").nth(i).tap();
        for (const d of "9999999") await page.locator(".pad").getByRole("button", { name: d, exact: true }).click();
        await page.getByRole("button", { name: "− Subtract" }).click();
    }
    let bad = await tileProblems(page);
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
    await page.getByLabel("Points per tap of + or −").fill("5");
    await page.getByLabel("Who wins").selectOption("low");
    await page.click("#sheet-close");
    await page.locator(".plus").first().tap();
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
    await page.locator(".score").first().tap();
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
        ok(await page.locator(".tile").count() === 12, "works offline");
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
