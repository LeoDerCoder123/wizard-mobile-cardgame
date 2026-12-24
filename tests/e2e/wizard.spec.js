import { test, expect } from '@playwright/test';
import { createVirtualMqttHub } from './helpers/mock-mqtt-transport.js';

function attachErrorCollectors(page, label) {
  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(`[${label}] ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(`[${label}] ${err.message}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      httpErrors.push(`[${label}] ${res.status()} ${res.url()}`);
    }
  });

  return { consoleErrors, pageErrors, httpErrors };
}

async function findPageWithVisible(pages, selector, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const page of pages) {
      const loc = page.locator(selector).first();
      if (await loc.isVisible().catch(() => false)) {
        return page;
      }
    }
    await pages[0].waitForTimeout(50);
  }
  throw new Error(`Timed out waiting for visible "${selector}" on any player page`);
}

async function handleChooseTrumpIfNeeded(pages) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    for (const page of pages) {
      if (await page.getByTestId('choose-trump-blue').isVisible().catch(() => false)) {
        await page.getByTestId('choose-trump-blue').click();
        await expect(page.getByTestId('choose-trump-blue')).toBeHidden();
        return;
      }
      if (await page.getByTestId('bid-btn-0').isVisible().catch(() => false)) {
        return;
      }
    }
    await pages[0].waitForTimeout(50);
  }
}

async function verifyPlusMinusOneBiddingZero(pages, round) {
  await handleChooseTrumpIfNeeded(pages);

  for (let turn = 0; turn < pages.length; turn += 1) {
    const bidderPage = await findPageWithVisible(pages, '[data-testid="bid-btn-0"]');
    if (turn === pages.length - 1) {
      // With all prior players bidding 0, dealer is forbidden from bidding `round`
      const forbiddenBtn = bidderPage.getByTestId(`bid-btn-${round}`);
      await expect(forbiddenBtn).toBeDisabled();
      await expect(forbiddenBtn).toHaveAttribute('data-forbidden', 'true');
    }
    await bidderPage.getByTestId('bid-btn-0').click();
    await expect(bidderPage.getByTestId('bid-btn-0')).toBeHidden();
  }
}

async function playSingleTurnAndVerifySuitRule(pages) {
  const activePage = await findPageWithVisible(pages, '#hand-cards [data-legal="true"]');
  let sawSuitRestriction = false;

  const suitHint = activePage.getByTestId('suit-hint');
  const illegalCards = activePage.locator('#hand-cards [data-legal="false"]');
  if (await suitHint.isVisible().catch(() => false)) {
    await expect(suitHint).toContainText('Farbzwang:');
    const illegalCount = await illegalCards.count();
    if (illegalCount > 0) {
      const firstIllegal = illegalCards.first();
      await expect(firstIllegal).toBeDisabled();
      // Force-clicking a disabled illegal card must not enable play-card-btn
      await firstIllegal.click({ force: true });
      await expect(activePage.getByTestId('play-card-btn')).toBeDisabled();
      sawSuitRestriction = true;
    }
  }

  // 2-step card play: tap once to select, then tap Ausspielen
  const legalCard = activePage.locator('#hand-cards [data-legal="true"]').first();
  const cardId = await legalCard.getAttribute('data-card-id');
  await legalCard.click();
  await expect(
    activePage.locator(`#hand-cards [data-card-id="${cardId}"]`),
  ).toHaveAttribute('data-selected', 'true');
  const playBtn = activePage.getByTestId('play-card-btn');
  await expect(playBtn).toBeEnabled();
  await playBtn.click();

  // Wait for authoritative host update to remove played card & end local turn
  await expect(
    activePage.locator(`#hand-cards [data-card-id="${cardId}"]`),
  ).toHaveCount(0);
  await expect(activePage.locator('.player-chip.is-me.is-active')).toHaveCount(0);

  return { activePage, sawSuitRestriction };
}

test('unmocked production bundle loads cleanly and initializes mqtt without polyfill/ESM errors', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const { consoleErrors, pageErrors, httpErrors } = attachErrorCollectors(page, 'unmocked');

  let wsAttemptCount = 0;
  // Intercept external WSS connections so offline/CI environments don't stall or emit socket console errors
  await page.routeWebSocket(/wss:\/\/.*/, (ws) => {
    wsAttemptCount += 1;
    ws.close({ code: 1000, reason: 'Smoke check close' });
  });

  await page.goto('/');
  await expect(page.getByTestId('lobby-screen')).toBeVisible();
  await expect(page.getByTestId('create-room-btn')).toBeVisible();

  const hasMockBridge = await page.evaluate(
    () => typeof window.__WIZARD_MQTT_CONNECT__ !== 'undefined',
  );
  expect(hasMockBridge).toBe(false);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(httpErrors).toEqual([]);

  // Trigger real bundled mqtt.connect via UI "Raum erstellen" and verify actual WSS probe attempt
  await page.getByTestId('name-input').fill('SmokeHost');
  await page.getByTestId('create-room-btn').click();
  await expect.poll(() => wsAttemptCount, { timeout: 5000 }).toBeGreaterThan(0);

  const lobbyErr = page.locator('#lobby-error');
  if (await lobbyErr.isVisible().catch(() => false)) {
    const errText = await lobbyErr.textContent();
    expect(errText).not.toMatch(
      /Buffer|process|SyntaxError|TypeError|ReferenceError|is not a function|export|unavailable/i,
    );
  }

  expect(pageErrors).toEqual([]);
  expect(httpErrors).toEqual([]);
  const bundlerErrors = consoleErrors.filter((msg) =>
    /Buffer|process|SyntaxError|TypeError|ReferenceError|is not a function|export/i.test(msg),
  );
  expect(bundlerErrors).toEqual([]);

  await context.close();
});

test('3-player mobile E2E flow: link/code join, Plus/Minus Eins, suit-following, trick pause, truth block & host/guest reload-reconnect', async ({
  browser,
}) => {
  test.setTimeout(90000);

  const hub = createVirtualMqttHub();
  const hostCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p3Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });

  await Promise.all([
    hub.attachContext(hostCtx),
    hub.attachContext(p2Ctx),
    hub.attachContext(p3Ctx),
  ]);

  const hostPage = await hostCtx.newPage();
  const p2Page = await p2Ctx.newPage();
  const p3Page = await p3Ctx.newPage();
  const pages = [hostPage, p2Page, p3Page];

  const collectors = [
    attachErrorCollectors(hostPage, 'host'),
    attachErrorCollectors(p2Page, 'p2'),
    attachErrorCollectors(p3Page, 'p3'),
  ];

  // 1. Host creates room & configures short5 + Plus/Minus Eins ON
  await hostPage.goto('/');
  await expect(hostPage.getByTestId('lobby-screen')).toBeVisible();
  await hostPage.getByTestId('name-input').fill('Alice');
  await hostPage.getByTestId('create-room-btn').click();

  const codeDisplay = hostPage.getByTestId('room-code-display');
  await expect(codeDisplay).toBeVisible();
  const roomCode = (await codeDisplay.textContent()).trim();
  expect(roomCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/);
  await expect(hostPage.locator('#lobby-connection-led')).toHaveAttribute(
    'data-status',
    'connected',
  );

  await hostPage.getByTestId('duration-select').selectOption('short5');
  await hostPage.getByTestId('plus-minus-toggle').check();

  const initialHistory = hub.getConnectHistory();
  expect(initialHistory.length).toBeGreaterThan(0);
  const lockedBrokerIndex = initialHistory[0].brokerIndex;

  // 2. Player 2 joins via share link (?room=...&b=...)
  await p2Page.goto(`/?room=${roomCode}&b=${lockedBrokerIndex}`);
  await expect(p2Page.getByTestId('join-code-input')).toHaveValue(roomCode);
  await p2Page.getByTestId('name-input').fill('Bob');
  await p2Page.getByTestId('join-code-btn').click();
  await expect(p2Page.getByTestId('room-code-display')).toHaveText(roomCode);

  // 3. Player 3 joins via manual 5-char code
  await p3Page.goto('/');
  await p3Page.getByTestId('name-input').fill('Clara');
  await p3Page.getByTestId('join-code-input').fill(roomCode);
  await p3Page.getByTestId('join-code-btn').click();
  await expect(p3Page.getByTestId('room-code-display')).toHaveText(roomCode);
  await expect(p3Page.locator('#guest-settings-summary')).toContainText('Plus/Minus Eins: AN');

  await expect(hostPage.locator('#lobby-player-count')).toHaveText('3');
  const startBtn = hostPage.getByTestId('start-game-btn');
  await expect(startBtn).toBeEnabled();
  await startBtn.click();

  // Wait for Table view on all 3 phones & verify strict 100dvh portrait layout
  for (const p of pages) {
    await expect(p.getByTestId('table-screen')).toBeVisible();
    await expect(p.getByTestId('round-indicator')).toHaveText('Rd 1/5');
    const fitsViewport = await p.evaluate(
      () => document.documentElement.scrollHeight <= window.innerHeight + 1,
    );
    expect(fitsViewport).toBe(true);
  }

  // 4. Round 1: Bidding (Plus/Minus Eins check) + Guest reload-reconnect mid-round
  await verifyPlusMinusOneBiddingZero(pages, 1);

  // Play 1st card of Round 1
  await playSingleTurnAndVerifySuitRule(pages);

  // Reload Guest (p2Page) mid-round and verify seamless reconnect on same brokerIndex
  await p2Page.reload();
  await expect(p2Page.getByTestId('table-screen')).toBeVisible();
  await expect(p2Page.getByTestId('round-indicator')).toHaveText('Rd 1/5');
  await expect(p2Page.getByTestId('connection-led')).toHaveAttribute('data-status', 'connected');
  expect(hub.getConnectHistory().every((c) => c.brokerIndex === lockedBrokerIndex)).toBe(true);

  // Play remaining 2 cards of Round 1
  await playSingleTurnAndVerifySuitRule(pages);
  await playSingleTurnAndVerifySuitRule(pages);

  // Verify ~2.2s TRICK_COMPLETE banner across all 3 pages in parallel and auto-advance to ROUND_SUMMARY
  await Promise.all(
    pages.map(async (p) => {
      await expect(p.getByTestId('trick-banner')).toBeVisible();
      await expect(p.getByTestId('trick-banner')).toContainText('gewinnt den Stich!');
    }),
  );
  await expect(hostPage.getByTestId('next-round-btn')).toBeVisible({ timeout: 6000 });

  // Verify Truth Block modal after Round 1
  await p2Page.getByTestId('truth-block-btn').click();
  await expect(p2Page.locator('#modal-backdrop')).toBeVisible();
  await expect(p2Page.locator('#modal-body .truth-table tbody tr')).toHaveCount(1);
  await expect(p2Page.locator('#modal-body .truth-table')).toContainText('+20');
  await expect(p2Page.locator('#modal-body .truth-table')).toContainText('-10');
  await p2Page.getByTestId('modal-close-btn').click();
  await expect(p2Page.locator('#modal-backdrop')).toBeHidden();

  // 5. Round 2 (and Round 3/4 if needed until suit-following restriction is verified)
  let suitRestrictionVerified = false;
  for (let round = 2; round <= 4; round += 1) {
    await hostPage.getByTestId('next-round-btn').click();
    for (const p of pages) {
      await expect(p.getByTestId('round-indicator')).toHaveText(`Rd ${round}/5`);
    }

    await verifyPlusMinusOneBiddingZero(pages, round);

    for (let trick = 1; trick <= round; trick += 1) {
      for (let turn = 0; turn < 3; turn += 1) {
        const { sawSuitRestriction } = await playSingleTurnAndVerifySuitRule(pages);
        if (sawSuitRestriction) {
          suitRestrictionVerified = true;
        }
      }

      // Verify TRICK_COMPLETE banner
      await expect(hostPage.getByTestId('trick-banner')).toBeVisible();

      // In Round 2 Trick 1, test Host reload-reconnect DURING TRICK_COMPLETE pause
      if (round === 2 && trick === 1) {
        await hostPage.reload();
        await expect(hostPage.getByTestId('table-screen')).toBeVisible();
        await expect(hostPage.getByTestId('round-indicator')).toHaveText('Rd 2/5');
        await expect(hostPage.getByTestId('connection-led')).toHaveAttribute(
          'data-status',
          'connected',
        );
        expect(
          hub.getConnectHistory().every((c) => c.brokerIndex === lockedBrokerIndex),
        ).toBe(true);
      }

      if (trick < round) {
        await expect(hostPage.locator('#center-status')).toContainText(
          `Stich ${trick + 1}/${round}`,
          { timeout: 6000 },
        );
      } else {
        await expect(hostPage.getByTestId('next-round-btn')).toBeVisible({ timeout: 6000 });
      }
    }

    if (round >= 2 && suitRestrictionVerified) {
      // Verify Truth Block accumulated rows & zero duplicate scoring
      await hostPage.getByTestId('truth-block-btn').click();
      await expect(hostPage.locator('#modal-body .truth-table tbody tr')).toHaveCount(round);
      await hostPage.getByTestId('modal-close-btn').click();
      break;
    }
  }

  expect(suitRestrictionVerified).toBe(true);

  // 6. Assert zero console.error, zero pageerror, zero >=400 HTTP responses on all 3 contexts
  for (const c of collectors) {
    expect(c.consoleErrors).toEqual([]);
    expect(c.pageErrors).toEqual([]);
    expect(c.httpErrors).toEqual([]);
  }

  await Promise.all([hostCtx.close(), p2Ctx.close(), p3Ctx.close()]);
});

test('deterministic Wizard trump card reveals CHOOSE_TRUMP UI for dealer and transitions cleanly to BIDDING', async ({
  browser,
}) => {
  test.setTimeout(45000);

  const hub = createVirtualMqttHub();
  const hostCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p3Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });

  // Deterministic RNG hook on Host: when armed before startGame, forces dealerIndex=0 and W1 at shuffled[3]
  await hostCtx.addInitScript(() => {
    const cryptoProto = window.Crypto?.prototype || Object.getPrototypeOf(window.crypto);
    const origGetRandomValues = cryptoProto.getRandomValues;
    let armedSeq = null;
    window.__armWizardTrumpRng = () => {
      // 1 draw for dealerIndex (0 -> Host), then 59 Fisher-Yates draws (i = 59..1):
      // i=59..53 -> 0xffffffff (identity), i=52 -> 257698037 (j=3 swaps W1 into slot 3), i=51..1 -> 0xffffffff
      armedSeq = [0];
      for (let i = 59; i >= 1; i -= 1) {
        armedSeq.push(i === 52 ? 257698037 : 0xffffffff);
      }
    };
    cryptoProto.getRandomValues = function (arr) {
      if (armedSeq && armedSeq.length > 0 && arr instanceof Uint32Array && arr.length === 1) {
        arr[0] = armedSeq.shift();
        if (armedSeq.length === 0) armedSeq = null;
        return arr;
      }
      return origGetRandomValues.call(this, arr);
    };
  });

  await Promise.all([
    hub.attachContext(hostCtx),
    hub.attachContext(p2Ctx),
    hub.attachContext(p3Ctx),
  ]);

  const hostPage = await hostCtx.newPage();
  const p2Page = await p2Ctx.newPage();
  const p3Page = await p3Ctx.newPage();
  const pages = [hostPage, p2Page, p3Page];
  const collectors = [
    attachErrorCollectors(hostPage, 'trump-host'),
    attachErrorCollectors(p2Page, 'trump-p2'),
    attachErrorCollectors(p3Page, 'trump-p3'),
  ];

  await hostPage.goto('/');
  await hostPage.getByTestId('name-input').fill('WizardHost');
  await hostPage.getByTestId('create-room-btn').click();
  const roomCode = (await hostPage.getByTestId('room-code-display').textContent()).trim();
  const brokerIndex = hub.getConnectHistory()[0].brokerIndex;

  await p2Page.goto(`/?room=${roomCode}&b=${brokerIndex}`);
  await p2Page.getByTestId('name-input').fill('P2');
  await p2Page.getByTestId('join-code-btn').click();

  await p3Page.goto(`/?room=${roomCode}&b=${brokerIndex}`);
  await p3Page.getByTestId('name-input').fill('P3');
  await p3Page.getByTestId('join-code-btn').click();

  await expect(hostPage.locator('#lobby-player-count')).toHaveText('3');
  await hostPage.evaluate(() => window.__armWizardTrumpRng());
  await hostPage.getByTestId('start-game-btn').click();

  // Host (dealerIndex 0) must see CHOOSE_TRUMP with all 4 suits; guests see waiting prompt
  for (const suit of ['blue', 'green', 'red', 'yellow']) {
    await expect(hostPage.getByTestId(`choose-trump-${suit}`)).toBeVisible();
  }
  await expect(p2Page.locator('#choose-trump-panel')).toBeVisible();
  await expect(p2Page.locator('#choose-trump-panel')).toContainText('wählt eine Trumpffarbe');

  // Choose 'red' (Zwerge) -> updates trump badge for all 3 players and moves to BIDDING (p2 first)
  await hostPage.getByTestId('choose-trump-red').click();
  for (const p of pages) {
    await expect(p.getByTestId('trump-badge')).toContainText('Zwerge');
  }
  await expect(p2Page.getByTestId('bid-btn-0')).toBeVisible();

  for (const c of collectors) {
    expect(c.consoleErrors).toEqual([]);
    expect(c.pageErrors).toEqual([]);
    expect(c.httpErrors).toEqual([]);
  }

  await Promise.all([hostCtx.close(), p2Ctx.close(), p3Ctx.close()]);
});
