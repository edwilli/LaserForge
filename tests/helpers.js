// Shared helpers for the LaserForge tests.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { expect } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const WORK = path.join(__dirname, '.work');
const FIX = path.join(__dirname, 'fixtures');
const PYTHON = process.env.PYTHON || 'python3';
const BED_W = 400, BED_H = 415;   // Falcon 5W work area ($130, $131)
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(WORK, { recursive: true });

let simCount = 0;
/** Start the GRBL simulator. Returns { port, exec(), alarm(), stop() }. */
async function startSim({ slow = 0, alarm = false } = {}) {
  const id = `${process.pid}-${++simCount}`;
  const portFile = path.join(WORK, `port-${id}.txt`), log = path.join(WORK, `exec-${id}.log`);
  const proc = spawn(PYTHON, [path.join(__dirname, 'grblsim.py'), portFile, log, String(slow), alarm ? 'alarm' : ''], { stdio: 'ignore' });
  for (let i = 0; !fs.existsSync(portFile) || !fs.readFileSync(portFile, 'utf8'); i++) {
    if (i > 100) throw new Error('The GRBL simulator did not start (it needs Linux, macOS or WSL).');
    await sleep(50);
  }
  await sleep(150);
  return {
    port: fs.readFileSync(portFile, 'utf8').trim(),
    /** Every line the simulated machine has finished, plus <RESET>/<HOMED>/<ALARM:n> markers. */
    exec: () => fs.readFileSync(log, 'utf8').replace(/\0/g, '').split('\n').filter(Boolean),
    /** Trip a hard limit (ALARM:1) right now. */
    alarm: () => process.kill(proc.pid, 'SIGUSR1'),
    stop: () => { try { proc.kill(); } catch (e) { } },
  };
}

/** Start a LaserForge server of our own (for tests that restart it). */
async function startServer(port, dataDir) {
  const proc = spawn(PYTHON, [path.join(ROOT, 'laserforge_server.py'), '--no-browser', '--plain', `--port=${port}`, `--data=${dataDir}`], { stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://localhost:${port}/api/machine`)).ok) return proc; } catch (e) { }
    await sleep(100);
  }
  proc.kill(); throw new Error('The LaserForge server did not start');
}

/**
 * Open LaserForge. Every request that leaves this computer is blocked and recorded, which proves the
 * app works offline. Page errors are collected in page.errors.
 */
async function openApp(page, url = '/') {
  page.errors = []; page.external = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.route(u => !/^(localhost|127\.0\.0\.1)$/.test(u.hostname) && /^https?:$/.test(u.protocol), r => {
    page.external.push(r.request().url()); return r.abort();
  });
  await page.goto(url);
  await page.waitForSelector('.zoombar');
  return page;
}

/** Screen position of a bed point (machine mm, origin front-left). */
async function bed(page) {
  const cb = await page.locator('.main canvas').boundingBox();
  const pad = 34, padL = 92, k = Math.min((cb.width - padL - pad) / BED_W, (cb.height - pad * 2) / BED_H);
  const ox = padL + (cb.width - padL - pad - BED_W * k) / 2, oy = (cb.height - BED_H * k) / 2;
  return (x, y) => [cb.x + ox + x * k, cb.y + oy + (BED_H - y) * k];
}

const field = (page, label) => page.locator(`label.field:has(span:text-is("${label}")) input`).first();
async function setField(page, label, value) {
  await field(page, label).fill(String(value));
  await field(page, label).press('Tab');
  await page.evaluate(() => document.activeElement.blur());
  await sleep(60);
}

/** Draw a rectangle from (x0,y0) to (x1,y1) in machine mm, optionally setting its passes and speed. */
async function drawRect(page, x0, y0, x1, y1, { passes, speed } = {}) {
  const at = await bed(page);
  await page.keyboard.press('r');
  await page.mouse.move(...at(x0, y0)); await page.mouse.down();
  await page.mouse.move(...at(x1, y1), { steps: 3 }); await page.mouse.up();
  if (passes) await setField(page, 'Passes', passes);
  if (speed) await setField(page, 'Speed', speed);
  await page.keyboard.press('v');
}

/** Add an image from tests/fixtures and place it. */
async function addImage(page, file, { width, x, y, resolution, speed } = {}) {
  await page.setInputFiles('header input[accept=".svg,.dxf,image/*"]', path.join(FIX, file));
  await page.waitForSelector('.refbox');
  if (width) await setField(page, 'Width', width);
  if (x !== undefined) await setField(page, 'X', x);
  if (y !== undefined) await setField(page, 'Y', y);
  if (resolution) await setField(page, 'Resolution', resolution);
  if (speed) await setField(page, 'Speed', speed);
}

/** Download the job's G-code and return its lines. */
async function saveGcode(page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Save G-code')]);
  return fs.readFileSync(await dl.path(), 'utf8').split('\n');
}

/** Connect through the LaserForge server to a simulator. */
async function connectServer(page, sim) {
  await page.locator('input[list=lf-ports]').fill(sim.port);
  await page.evaluate(() => document.activeElement.blur());
  await page.click('button:has-text("Connect laser")');
  // the simulator can be slow to answer on a busy machine (once seen at just over 10 s): allow 20
  await expect(page.locator('.log')).toContainText('GRBL is responding', { timeout: 20000 });
}

async function disconnect(page) {
  const b = page.locator('button:has-text("Disconnect")');
  if (await b.count()) await b.first().click();
}

const progressText = page => page.locator('.progress + .meta').innerText().catch(() => '');
async function waitFinished(page, timeout = 60000) {
  await expect(page.locator('.progress + .meta')).toHaveText(/Finished/, { timeout });
}
const logText = page => page.locator('.log').innerText();

/** Count G1 moves whose X is one of the given values. */
const movesAtX = (lines, xs) => lines.filter(l => new RegExp(`^G1 X(${xs.join('|')}) `).test(l)).length;

module.exports = {
  ROOT, WORK, FIX, sleep, startSim, startServer, openApp, bed, field, setField, drawRect, addImage, saveGcode,
  connectServer, disconnect, progressText, waitFinished, logText, movesAtX,
};
