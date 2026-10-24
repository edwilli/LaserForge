// An ALARM in the middle of a job (limit switch, etc.) must stop the job: nothing more is sent,
// the log says what happened, and the operator is told to home before going on.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

async function design(page) {
  for (const x0 of [20, 60, 100]) await H.drawRect(page, x0, 40, x0 + 20, 20, { passes: 6, speed: 1200 });
}

test('server mode: an alarm mid-job stops the job', async ({ page }) => {
  const sim = await H.startSim({ slow: 0.25 });
  try {
    await H.openApp(page);
    await H.connectServer(page, sim);
    await design(page);
    await page.click('button.primary:has-text("Start")');
    await expect.poll(() => sim.exec().filter(l => /^G1 /.test(l)).length, { timeout: 30000 }).toBeGreaterThan(6);
    sim.alarm();
    await expect(page.locator('.log')).toContainText('ALARM:1', { timeout: 5000 });
    await expect(page.locator('.log')).toContainText('The job was stopped');
    await expect(page.locator('.log')).toContainText('Hard limit');
    await page.waitForTimeout(1500);
    const ex = sim.exec(), at = ex.indexOf('<ALARM:1>');
    expect(at).toBeGreaterThan(0);
    expect(ex.slice(at + 1).filter(l => l.startsWith('<REJECTED>')), 'no G-code was sent after the alarm').toEqual([]);
    expect(await H.progressText(page)).not.toMatch(/^Finished/);
    expect(await H.logText(page)).not.toMatch(/error:9/);
    // Start stays locked until the machine is homed, as the message says.
    await expect(page.locator('button.primary:has-text("Start")')).toBeDisabled();
    await page.click('button:text-is("Home")');
    await expect.poll(() => sim.exec().includes('<HOMED>'), { timeout: 5000 }).toBe(true);
    await expect(page.locator('button.primary:has-text("Start")')).toBeEnabled({ timeout: 5000 });
    expect(page.errors).toEqual([]);
  } finally {
    await H.disconnect(page); sim.stop();
  }
});

test('Browser USB mode: an alarm mid-job stops the job', async ({ page }) => {
  await page.addInitScript(H.fakeSerial);
  await H.openApp(page);
  await H.connectDirect(page);
  await design(page);
  await page.click('button.primary:has-text("Start")');
  await page.waitForFunction(() => window.__exec.filter(l => /^G1 /.test(l)).length > 6, null, { timeout: 20000 });
  await page.evaluate(() => window.__alarmNow());
  await expect(page.locator('.log')).toContainText('ALARM:1', { timeout: 5000 });
  await expect(page.locator('.log')).toContainText('The job was stopped');
  await page.waitForTimeout(1000);
  const ex = await page.evaluate(() => window.__exec.slice()), at = ex.indexOf('<ALARM:1>');
  expect(ex.slice(at + 1).filter(l => l.startsWith('<REJECTED>')), 'no G-code was sent after the alarm').toEqual([]);
  expect(await H.progressText(page)).not.toMatch(/^Finished/);
  await expect(page.locator('button.primary:has-text("Start")')).toBeDisabled();
  await page.click('button:text-is("Home")');
  await expect(page.locator('button.primary:has-text("Start")')).toBeEnabled({ timeout: 5000 });
  expect(page.errors).toEqual([]);
});
