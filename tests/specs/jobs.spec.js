// Running jobs: "Next shape", surviving a browser crash, and "Save & stop for later" across a power-off.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

test('Next shape skips the rest of the current shape and its later passes', async ({ page }) => {
  const sim = await H.startSim({ slow: 0.1 });
  try {
    await H.openApp(page);
    await H.connectServer(page, sim);
    for (const x0 of [20, 60, 100]) await H.drawRect(page, x0, 40, x0 + 20, 20, { passes: 3 });
    // start, then wait until rectangle 2 is part-way through its second pass
    await page.click('button.primary:has-text("Start")');
    await expect.poll(() => H.movesAtX(sim.exec(), ['60', '80']), { timeout: 60000, intervals: [20] }).toBeGreaterThanOrEqual(6);
    await page.click('button:has-text("Next shape")');
    await H.waitFinished(page, 30000);
    const ex = sim.exec(), r = ex.lastIndexOf('<RESET>'), before = ex.slice(0, r), after = ex.slice(r + 1);
    expect(r).toBeGreaterThan(0);
    expect(H.movesAtX(before, ['60', '80']), 'rectangle 2 was part-way through when skipped').toBeLessThan(12);
    expect(H.movesAtX(after, ['20', '40']), 'rectangle 1 is not cut again').toBe(0);
    expect(H.movesAtX(after, ['60', '80']), 'rest of rectangle 2 skipped').toBe(0);
    expect(H.movesAtX(before, ['100', '120']) + H.movesAtX(after, ['100', '120']), 'rectangle 3 cut in full').toBe(12);
    expect(await H.logText(page)).toMatch(/Skipped Rectangle 2/);
    expect(page.errors).toEqual([]);
  } finally {
    await H.disconnect(page); sim.stop();
  }
});

test('the job keeps running when the browser closes, and the new page can skip', async ({ page, context }) => {
  const sim = await H.startSim({ slow: 0.15 });
  let pg = page;
  try {
    await H.openApp(pg);
    await H.connectServer(pg, sim);
    await H.addImage(pg, 'dark.png', { width: 60, x: 150, y: 150, resolution: 4 });
    for (const x0 of [20, 60]) await H.drawRect(pg, x0, 40, x0 + 20, 20, { passes: 3 });
    await pg.click('button.primary:has-text("Start")');
    await pg.waitForTimeout(1500);
    await pg.close();                                  // the browser "crashes"
    const t0 = sim.exec().length; await H.sleep(2500);
    expect(sim.exec().length, 'the laser kept working with no browser').toBeGreaterThan(t0);
    pg = await context.newPage();
    await H.openApp(pg);
    await expect(pg.locator('.log')).toContainText('Reattached', { timeout: 5000 });
    await pg.click('button:has-text("Next shape")');
    await expect(pg.locator('.log')).toContainText('Skipped', { timeout: 15000 });
    await H.waitFinished(pg, 90000);
    const ex = sim.exec(), after = ex.slice(ex.lastIndexOf('<RESET>') + 1);
    expect(H.movesAtX(after, ['20', '40'])).toBe(12);
    expect(H.movesAtX(after, ['60', '80'])).toBe(12);
    expect(pg.errors).toEqual([]);
  } finally {
    await H.disconnect(pg).catch(() => {}); sim.stop();
  }
});

test('Save & stop for later, power off, home, resume = same moves as an uninterrupted run', async ({ browser }) => {
  test.setTimeout(300_000);
  const PORT = 8767, data = path.join(H.WORK, 'resume-data');
  fs.rmSync(data, { recursive: true, force: true });
  let sim = await H.startSim({ slow: 0.15 }), srv = await H.startServer(PORT, data);
  const ctx = await browser.newContext({ baseURL: `http://localhost:${PORT}`, viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  try {
    let pg = await H.openApp(await ctx.newPage());
    await H.connectServer(pg, sim);
    await H.addImage(pg, 'dark.png', { width: 30, x: 100, y: 100, resolution: 3, speed: 3000 });
    for (const x0 of [20, 60]) await H.drawRect(pg, x0, 40, x0 + 20, 20, { passes: 3, speed: 1500 });

    // reference: an uninterrupted run
    const n0 = sim.exec().length;
    await pg.click('button.primary:has-text("Start")');
    await H.waitFinished(pg, 180000);
    const reference = sim.exec().slice(n0);

    // the same job again, saved part-way
    await H.sleep(500); const n1 = sim.exec().length;
    await pg.click('button.primary:has-text("Start")'); await H.sleep(6000);
    await pg.click('button:has-text("Save & stop for later")');
    await pg.waitForSelector('.savedcard', { timeout: 60000 });
    await H.sleep(500);
    const partA = sim.exec().slice(n1).filter((l, i, a) => !(i === a.length - 1 && l === 'M5'));
    expect(fs.existsSync(path.join(data, 'laserforge_saved_job.json'))).toBe(true);

    // power off: server, laser and browser all go away
    await pg.close(); srv.kill('SIGINT'); sim.stop(); await H.sleep(1500);

    // next day: GRBL powers up locked
    sim = await H.startSim({ slow: 0.15, alarm: true }); srv = await H.startServer(PORT, data);
    pg = await H.openApp(await ctx.newPage());
    await expect(pg.locator('.savedcard')).toBeVisible();
    await H.connectServer(pg, sim);
    const resume = pg.locator('.savedcard button.primary:has-text("Resume")');
    await expect(resume).toBeDisabled();
    await pg.locator('.console input').fill('$X'); await pg.keyboard.press('Enter'); await H.sleep(800);
    await expect(resume, 'unlocking alone is not enough: it must home').toBeDisabled();
    await pg.click('.savedcard button:has-text("Home now")');
    await expect(resume).toBeEnabled({ timeout: 10000 });
    await resume.click();
    await H.waitFinished(pg, 180000);
    const partB = sim.exec().filter(l => l !== '<HOMED>');
    const pre = partB.slice(0, partB.findIndex((l, i) => i > 0 && !/^(G21|G90|M4 S0|G0 X[\d.]+ Y[\d.]+|F[\d.]+|S[\d.]+)$/.test(l)));
    const resumed = partA.concat(partB.slice(pre.length));
    expect(resumed).toEqual(reference);
    expect(fs.existsSync(path.join(data, 'laserforge_saved_job.json')), 'saved job removed after resuming').toBe(false);
    expect(pg.errors).toEqual([]);
  } finally {
    await ctx.close(); srv.kill('SIGINT'); sim.stop();
  }
});
