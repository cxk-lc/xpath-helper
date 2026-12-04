const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require(process.env.XPATH_PLAYWRIGHT_MODULE || 'playwright');

const extension = path.resolve(__dirname, '../extension');
const pickClick = {modifiers: ['Control']};

async function serve(body, headers = {}) {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
    response.end(body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function toggle(worker) {
  return worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return togglePanel(tab);
  });
}

async function highlighted(pageOrFrame, kind = 'active') {
  const outline = pageOrFrame.locator(`#xpath-assistant-highlights [data-highlight="${kind}"]`).first();
  await outline.waitFor({ state: 'visible' });
  return outline;
}

function highlightsLayer(pageOrFrame) {
  return pageOrFrame.locator('#xpath-assistant-highlights [data-highlight-layer]');
}

async function outlineStyle(outline) {
  return outline.evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.borderTopWidth, style.borderTopStyle];
  });
}

async function withFlash(layer, run) {
  const animation = await layer.evaluateHandle(async (element) => {
    const deadline = performance.now() + 1000;
    while (performance.now() < deadline) {
      const [current] = element.getAnimations();
      if (current) return current;
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    throw new Error('没有检测到闪烁动画');
  });
  try {
    return await animation.evaluate(run);
  } finally {
    await animation.dispose();
  }
}

async function verifyFlash(layer) {
  const flash = await withFlash(layer, async (animation) => {
    const element = animation.effect.target;
    const animationCount = element.getAnimations().length;
    window.xpathTestFlash = animation;
    const {duration, iterations} = animation.effect.getTiming();
    const playState = animation.playState;
    // Sample the effect at fixed times so independently scheduled frames use the same checkpoints.
    animation.pause();
    await animation.ready;
    const opacity = [125, 375, 625, 875, 1125, 1375].map((time) => {
      animation.currentTime = time;
      return Number(getComputedStyle(element).opacity);
    });
    animation.currentTime = 375;
    return {animationCount, duration, iterations, playState, opacity};
  });
  assert.equal(flash.animationCount, 1);
  assert.equal(flash.playState, 'running');
  assert.equal(flash.duration, 500);
  assert.equal(flash.iterations, 3);
  for (const [index, expected] of [1, 0.2, 1, 0.2, 1, 0.2].entries()) {
    assert.ok(Math.abs(flash.opacity[index] - expected) <= 0.01,
      `闪烁样本 ${index + 1} 的实际不透明度 ${flash.opacity[index]}，预期 ${expected}`);
  }
}

async function pauseFlash(layer) {
  assert.equal(await withFlash(layer, async (animation) => {
    animation.pause();
    await animation.ready;
    return animation.playState;
  }), 'paused');
}

async function finishFlash(layer) {
  const result = await withFlash(layer, async (animation) => {
    const element = animation.effect.target;
    animation.finish();
    await animation.finished;
    return {opacity: Number(getComputedStyle(element).opacity), finishedAt: performance.now()};
  });
  assert.equal(result.opacity, 1);
  return result.finishedAt;
}

function similarOrders(attribute) {
  const articles = ['first', 'second', 'third', 'archive'].map((name) => {
    const value = name === 'archive' ? 'archive-order' : 'review-order';
    return `<article>
      <button id="similar-${name}" class="similar-action" ${attribute}="${value}">主按钮 ${name}</button>
      <button id="similar-${name}-sibling" class="similar-action" ${attribute}="${value}">同属性兄弟按钮 ${name}</button>
    </article>`;
  });
  return `<section id="similar-orders">${articles.join('')}
    <aside><span><button id="similar-mismatch" ${attribute}="review-order">不同层级按钮</button></span></aside>
  </section>`;
}

async function matchedIds(pageOrFrame, xpath) {
  return pageOrFrame.locator('body').evaluate((body, expression) => {
    const doc = body.ownerDocument;
    const result = doc.evaluate(expression, doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    return Array.from({length: result.snapshotLength}, (_, index) => result.snapshotItem(index).id);
  }, xpath);
}

test('Edge 加载新版扩展并执行用户操作', { timeout: 120000 }, async (t) => {
  const child = await serve(`<!doctype html><meta charset="utf-8"><title>子页面</title>
    <main><button id="child" class="target">子框架</button></main>${similarOrders('data-testid')}`);
  t.after(() => child.server.close());
  const parent = await serve(`<!doctype html><meta charset="utf-8"><title>XPath 测试页</title>
    <style>body{margin:30px}button{margin:4px}iframe{display:block;width:420px;height:150px}</style>
    <a id="site-link" href="#orders">默认链接</a><main id="orders">
      <button id="first" class="target">待处理</button>
      <button id="second" class="target">处理中</button>
      <button id="resolved">已完成</button>
    </main><iframe id="child-frame" src="${child.url}"></iframe>${similarOrders('data-action')}
    <form id="site-shortcut-form">
      <label for="site-shortcut-field">网页表单</label><input id="site-shortcut-field">
      <button type="submit">提交网页表单</button>
    </form>
    <script>
      window.addEventListener('keydown', (event) => {
        const form = document.getElementById('site-shortcut-form');
        if (!form.dataset.shortcutFixture || event.key !== 'Enter' || !event.metaKey) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
    </script>`);
  t.after(() => parent.server.close());

  const profile = await mkdtemp(path.join(os.tmpdir(), 'xpath-edge-test-'));
  let context;
  t.after(async () => {
    await context?.close();
    // Use a temporary profile that was created for this test run.
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  context = await chromium.launchPersistentContext(profile, {
    channel: 'msedge',
    headless: process.env.XPATH_SHOW_BROWSER !== '1',
    viewport: { width: 1150, height: 850 },
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const page = context.pages()[0] || await context.newPage();
  await page.goto(parent.url);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: parent.url});
  const frame = page.frameLocator('#child-frame');
  const root = page.locator('#xpath-assistant-root');
  const input = root.getByRole('textbox', { name: 'XPath 表达式' });
  const expand = root.getByRole('button', { name: '展开面板', exact: true });
  const collapse = root.getByRole('button', { name: '收起面板', exact: true });
  const execute = root.getByRole('button', { name: '执行并高亮', exact: true });
  const clear = root.getByRole('button', { name: '清除高亮', exact: true });
  const panel = root.getByRole('complementary', { name: 'XPath 助手悬浮面板' });

  await testStep('加载 1.0.0、打开和关闭面板、展开快捷键', async () => {
    assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version), '1.0.0');
    assert.equal(await worker.evaluate(() => chrome.action.onClicked.hasListeners()), true);
    assert.deepEqual(await toggle(worker), {ok: true});
    await input.waitFor();
    assert.equal(await input.inputValue(), '//a[@href]');
    const shortcuts = root.getByRole('button', { name: /快捷键/ }).first();
    await shortcuts.click();
    const shortcutList = root.getByRole('region', { name: '所有快捷键' });
    await shortcutList.getByText('Esc', { exact: true }).waitFor();
    await shortcutList.locator('kbd').filter({hasText: /^Ctrl/}).first().waitFor();
    await shortcutList.locator('kbd').filter({hasText: /Enter/}).first().waitFor();
    await toggle(worker);
    await root.waitFor({ state: 'detached' });
    await toggle(worker);
    await input.waitFor();
  });

  await testStep('查询面板快捷键绕过宿主捕获，自动展开按实际焦点恢复', async () => {
    const form = page.locator('#site-shortcut-form');
    const field = page.locator('#site-shortcut-field');
    await form.evaluate((element) => {
      element.dataset.shortcutFixture = 'active';
      const controller = new AbortController();
      window.xpathTestShortcutListeners = controller;
      function record(name) {
        element.dataset[name] = String(Number(element.dataset[name] || 0) + 1);
      }
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (element.contains(event.target)) element.requestSubmit();
        else record('otherShortcuts');
      }, {capture: true, signal: controller.signal});
      element.addEventListener('submit', (event) => {
        event.preventDefault();
        record('submissions');
      }, {signal: controller.signal});
    });

    try {
      const layer = highlightsLayer(page);
      await input.fill('//*[@id="first"]');
      await clear.focus();
      await page.keyboard.press('Control+Enter');
      await expand.waitFor({timeout: 2000});
      await finishFlash(layer);
      await input.waitFor();
      await page.waitForFunction(() => {
        const shadow = document.getElementById('xpath-assistant-root')?.shadowRoot;
        return shadow?.activeElement?.id === 'xpath-entry';
      });
      await root.locator('pre[aria-label="当前节点源码"]').filter({hasText: /<button id="first"/}).waitFor();

      const queryTab = root.getByRole('tab', {name: '查询', exact: true});
      await input.fill('//*[@id="second"]');
      await queryTab.focus();
      await page.keyboard.press('Meta+Enter');
      await expand.waitFor();
      await pauseFlash(layer);
      await field.focus();
      await finishFlash(layer);
      await input.waitFor();
      assert.equal(await field.evaluate((element) => element === document.activeElement), true);
      const source = root.locator('pre[aria-label="当前节点源码"]');
      await source.filter({hasText: /<button id="second"/}).waitFor();

      await input.fill('//*[@id="resolved"]');
      const referenceTab = root.getByRole('tab', {name: 'XPath 参考', exact: true});
      await referenceTab.click();
      const search = root.locator('#sample-search');
      const previousShortcuts = Number(await form.getAttribute('data-other-shortcuts') || 0);
      await search.press('Control+Enter');
      assert.equal(Number(await form.getAttribute('data-other-shortcuts')), previousShortcuts + 1);
      assert.equal(await referenceTab.getAttribute('aria-selected'), 'true');
      await queryTab.click();
      await field.press('Control+Enter');
      assert.equal(await form.getAttribute('data-submissions'), '1');
      assert.equal(await field.evaluate((element) => element === document.activeElement), true);
      assert.equal(await input.inputValue(), '//*[@id="resolved"]');
      await source.filter({hasText: /<button id="second"/}).waitFor();
    } finally {
      await form.evaluate((element) => {
        delete element.dataset.shortcutFixture;
        window.xpathTestShortcutListeners.abort();
        delete window.xpathTestShortcutListeners;
      });
    }
  });

  await testStep('跨来源查询、高亮闪烁、循环跳转、分析和清除', async () => {
    await input.fill('//button[@class="target"]');
    await input.press('Control+Enter');
    const activeOutline = await highlighted(page);
    const layers = [highlightsLayer(page), highlightsLayer(frame)];
    await Promise.all(layers.map(verifyFlash));
    assert.deepEqual(await outlineStyle(activeOutline), ['5px', 'solid']);
    assert.deepEqual(await outlineStyle(await highlighted(page, 'match')), ['4px', 'solid']);
    await expand.click();
    await root.getByText('待处理', { exact: true }).first().waitFor();
    await root.getByText('处理中', { exact: true }).first().waitFor();
    await root.getByText('子框架', { exact: true }).first().waitFor();
    const previous = root.getByRole('button', { name: '上一项', exact: true });
    const next = root.getByRole('button', { name: '下一项', exact: true });
    await previous.click();
    assert.deepEqual(await outlineStyle(await highlighted(frame)), ['5px', 'solid']);
    await next.click();
    await highlighted(page);
    for (const layer of layers) {
      assert.deepEqual(await layer.evaluate((element) => {
        const [animation] = element.getAnimations();
        return [animation === window.xpathTestFlash, animation?.playState, animation?.currentTime];
      }), [true, 'paused', 375]);
    }
    const source = root.locator('pre[aria-label="当前节点源码"]');
    await source.filter({hasText: /<button id="first"/}).waitFor();
    await root.getByRole('button', { name: '复制分析', exact: true }).click();
    await root.getByText(/已复制分析/).waitFor();
    const analysis = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(analysis, /<main id="orders"/);
    assert.match(analysis, /后一兄弟节点源码：\s*<button id="second"/);
    await root.getByRole('button', { name: 'main#orders', exact: true }).click();
    await source.filter({hasText: /<main id="orders"/}).waitFor();
    await clear.click();
    await page.locator('#xpath-assistant-highlights [data-highlight]').first().waitFor({ state: 'hidden' });
    await frame.locator('#xpath-assistant-highlights [data-highlight]').first().waitFor({ state: 'hidden' });
    for (const pageOrFrame of [page, frame]) {
      assert.equal(await pageOrFrame.locator('body').evaluate(() => {
        const state = window.xpathTestFlash.playState;
        delete window.xpathTestFlash;
        return state;
      }), 'idle');
    }
    assert.equal(await input.inputValue(), '//button[@class="target"]');
  });

  await testStep('等最后一个框架闪完再等 500 毫秒自动展开', async () => {
    await input.fill('//button[@class="target"]');
    await execute.click();
    await highlighted(page);
    const mainLayer = highlightsLayer(page);
    const childLayer = highlightsLayer(frame);
    await Promise.all([pauseFlash(mainLayer), pauseFlash(childLayer)]);
    await expand.waitFor();
    await finishFlash(childLayer);
    // A fixed two-second timer must not reopen the panel while the main frame is still paused.
    await staysCollapsed(2150);

    const delay = await withFlash(mainLayer, (animation) => {
      const panelRoot = document.querySelector('#xpath-assistant-root').shadowRoot;
      const panel = panelRoot.querySelector('aside[aria-label="XPath 助手悬浮面板"]');
      if (!panel.hidden) throw new Error('最后一个动画结束前面板应保持收起');
      return new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (panel.hidden) return;
          observer.disconnect();
          clearTimeout(timeout);
          resolve(performance.now() - finishTime);
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(new Error('最后一个动画结束后面板未自动展开'));
        }, 2500);
        observer.observe(panel, {attributes: true, attributeFilter: ['hidden']});
        const finishTime = performance.now();
        animation.finish();
      });
    });
    assert.ok(delay >= 490, `动画结束后仅 ${delay.toFixed(1)} 毫秒就展开了面板`);
    t.diagnostic(`最后一个动画结束后 ${Math.round(delay)} 毫秒展开面板`);
    assert.equal(await root.locator('#match-position').textContent(), '1/3');
    await highlighted(page);
  });

  await testStep('手动收起、后续查询和关闭时处理先前高亮', async () => {
    const mainXPath = '//*[@id="first"]';
    const childXPath = '//*[@id="child"]';
    const mainLayer = highlightsLayer(page);
    const childLayer = highlightsLayer(frame);

    await input.fill(mainXPath);
    await execute.click();
    await highlighted(page);
    await pauseFlash(mainLayer);
    const finishedAt = await finishFlash(mainLayer);
    await staysCollapsed(100);
    await expand.click();
    await collapse.click();
    const manualDelay = await page.evaluate((finished) => performance.now() - finished, finishedAt);
    assert.ok(manualDelay < 500, `手动收起用时 ${manualDelay.toFixed(1)} 毫秒，超出等待窗口`);
    await staysCollapsed(600);
    await expand.click();

    await input.fill(mainXPath);
    await execute.click();
    await highlighted(page);
    await pauseFlash(mainLayer);
    await expand.click();
    await input.fill(childXPath);
    await execute.click();
    await highlighted(frame);
    await pauseFlash(childLayer);
    await mainLayer.waitFor({state: 'detached'});
    await staysCollapsed();
    await finishFlash(childLayer);
    await input.waitFor();
    assert.equal(await input.inputValue(), childXPath);
    assert.equal(await root.locator('#match-position').textContent(), '1/1');

    await input.fill(mainXPath);
    await execute.click();
    await highlighted(page);
    await pauseFlash(mainLayer);
    assert.deepEqual(await toggle(worker), {ok: true});
    await root.waitFor({state: 'detached'});
    await mainLayer.waitFor({state: 'detached'});
    assert.deepEqual(await toggle(worker), {ok: true});
    await input.waitFor();
    await collapse.click();
    await staysCollapsed();
    await expand.click();
  });

  await testStep('iframe 路径、属性节点和文本节点', async () => {
    await input.fill('//*[@id="child-frame"]\n//*[@id="child"]');
    await execute.click();
    await highlighted(frame);
    await finishFlash(highlightsLayer(frame));
    await input.waitFor();
    await highlighted(frame);
    await root.getByText('子框架', { exact: true }).first().waitFor();
    await root.getByRole('button', { name: '重新校验', exact: true }).click();
    await highlighted(frame);
    await input.waitFor();
    assert.equal((await input.inputValue()).split('\n').length, 2);
    await input.fill('//*[@id="first"]/@id | //*[@id="first"]/text()');
    await execute.click();
    await highlighted(page);
    await input.waitFor();
    await root.getByText(/2\s*条|1\s*\/\s*2/).first().waitFor();
    await input.fill('/html/*[last()]');
    await execute.click();
    await input.waitFor();
    await root.locator('.node-label').filter({hasText: 'body'}).first().waitFor();
    await clear.click();
  });

  await testStep('空输入、非法表达式、标量和零命中', async () => {
    for (const [xpath, feedback] of [
      ['', /输入 XPath/],
      ['//[', /无效|非法|语法/],
      ['count(//button)', /返回节点/],
      ['//*[@id="missing"]', /0\s*条|0\s*\/\s*0|未找到/],
    ]) {
      await input.fill(xpath);
      await execute.click();
      await input.waitFor();
      await root.getByText(feedback).first().waitFor();
    }
  });

  await testStep('部分 frame 不可访问时保留成功结果', async () => {
    await page.evaluate(() => {
      const restricted = document.createElement('iframe');
      restricted.id = 'restricted-frame';
      restricted.src = 'data:text/html,<p>Restricted</p>';
      document.body.append(restricted);
    });
    await page.frameLocator('#restricted-frame').getByText('Restricted', { exact: true }).waitFor();
    await input.fill('//*[@id="first"]');
    await execute.click();
    await input.waitFor();
    await root.getByText(/匹配 1 条，1 个框架查询失败/).waitFor();
    await page.locator('#restricted-frame').evaluate((element) => element.remove());
    await clear.click();
  });

  const similar = root.getByRole('button', {name: '拾取相似', exact: true});
  const picker = root.locator('[aria-label="拾取状态"]');
  const mask = page.locator('#xpath-assistant-highlights [data-picker-mask]');
  const hoverOutline = page.locator('#xpath-assistant-highlights [data-highlight="hover"]');
  const pickerSamples = picker.locator('[aria-label="样本 XPath"] code');
  const resultSamples = panel.locator('[aria-label="样本 XPath"] code');
  const firstSample = page.locator('#similar-first');
  const expectedSimilarIds = ['similar-first', 'similar-second', 'similar-third'];

  await testStep('三种拾取保留网页普通点击，Ctrl 左键才采集，蒙版覆盖视口且不拦截操作', async () => {
    const siteLink = page.locator('#site-link');
    await siteLink.evaluate((link) => {
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        link.addEventListener(type, (event) => {
          const oldEvents = link.dataset.events || '';
          link.dataset.events = `${oldEvents}${type}:${event.defaultPrevented};`;
        });
      }
    });
    for (const name of ['拾取元素', '拾取多个', '拾取相似']) {
      await siteLink.evaluate((link) => { link.dataset.events = ''; });
      await root.getByRole('button', {name, exact: true}).click();
      await mask.waitFor();
      await picker.getByText('按住 Ctrl 并点击', {exact: true}).waitFor();
      const maskStyle = await mask.evaluate((element) => {
        const style = getComputedStyle(element);
        const {left, top, width, height} = element.getBoundingClientRect();
        return {
          color: style.backgroundColor.match(/[\d.]+/g)?.map(Number),
          pointerEvents: style.pointerEvents,
          fillsViewport: left === 0 && top === 0 && width === innerWidth && height === innerHeight,
        };
      });
      assert.equal(maskStyle.pointerEvents, 'none');
      assert.deepEqual(maskStyle.color?.slice(0, 3), [36, 73, 220]);
      assert.ok(Math.abs(maskStyle.color[3] - 0.08) <= 0.01);
      assert.equal(maskStyle.fillsViewport, true);
      assert.equal(await mask.count(), 1);
      assert.equal(await frame.locator('#xpath-assistant-highlights [data-picker-mask]').count(), 0);

      await siteLink.hover();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await hoverOutline.count(), 0);
      await siteLink.click();
      assert.equal(await siteLink.getAttribute('data-events'), 'pointerdown:false;pointerup:false;click:false;');
      await page.waitForURL(url => url.hash === '#orders');
      await picker.waitFor();
      await input.waitFor({state: 'hidden'});
      assert.equal(await pickerSamples.count(), 0);
      if (name === '拾取多个') await picker.getByText('已选 0 个', {exact: true}).waitFor();
      assert.equal(await page.locator('#xpath-assistant-highlights [data-highlight]').count(), 0);

      await page.evaluate(() => history.replaceState(null, '', location.pathname));
      assert.deepEqual(await hoverToPick(siteLink), ['3px', 'dashed']);
      await hoverOutline.waitFor({state: 'hidden'});
      await mask.waitFor();
      if (name === '拾取元素') {
        const tabsBefore = await browserTabState();
        await siteLink.click(pickClick);
        await input.waitFor();
        await mask.waitFor({state: 'hidden'});
        await highlighted(page);
        assert.match(await input.inputValue(), /site-link/);
        assert.equal(await siteLink.getAttribute('data-events'), 'pointerdown:false;pointerup:false;click:false;');
        assert.equal(new URL(page.url()).hash, '');
        assert.deepEqual(await browserTabState(), tabsBefore);
      } else {
        await page.keyboard.press('Escape');
        await input.waitFor();
        await mask.waitFor({state: 'hidden'});
      }
    }
  });

  await testStep('双样本拾取等待第二次点击，拒绝不同结构后可以直接重新选择', async () => {
    await similar.click();
    await picker.getByText('请选择第一个样本', {exact: true}).waitFor();
    await hoverToPick(firstSample);
    await firstSample.click(pickClick);
    await pickerSamples.first().waitFor();
    assert.equal(await pickerSamples.count(), 1);
    assert.match(await pickerSamples.first().textContent(), /similar-first/);
    await picker.getByText('请选择第二个样本', {exact: true}).waitFor();
    await input.waitFor({state: 'hidden'});
    await mask.waitFor();

    await firstSample.click(pickClick);
    await picker.getByText('请选择一个不同的元素作为第二个样本。', {exact: true}).waitFor();
    assert.equal(await pickerSamples.count(), 1);

    await page.locator('#similar-mismatch').click(pickClick);
    await picker.getByText('两个样本的结构无法对齐，请重新选择第二个样本。', {exact: true}).waitFor();
    const rejectedSamples = await pickerSamples.allTextContents();
    assert.equal(rejectedSamples.length, 2);
    assert.match(rejectedSamples[0], /similar-first/);
    assert.match(rejectedSamples[1], /similar-mismatch/);
    await mask.waitFor();
    await page.waitForFunction(() => {
      const sample = document.getElementById('similar-first').getBoundingClientRect();
      const overlay = document.getElementById('xpath-assistant-highlights')?.shadowRoot;
      return [...(overlay?.querySelectorAll('[data-highlight]:not([data-highlight="hover"])') || [])].some(element => {
        const outline = element.getBoundingClientRect();
        return Math.abs(outline.x - sample.x) < 1 && Math.abs(outline.y - sample.y) < 1;
      });
    });

    await page.locator('#similar-second').click(pickClick);
    await input.waitFor();
    await picker.waitFor({state: 'hidden'});
    await mask.waitFor({state: 'hidden'});
    await resultSamples.nth(1).waitFor();
    const acceptedSamples = await resultSamples.allTextContents();
    assert.equal(acceptedSamples.length, 2);
    assert.match(acceptedSamples[0], /similar-first/);
    assert.match(acceptedSamples[1], /similar-second/);
    const xpath = await input.inputValue();
    assert.match(xpath, /@data-action/);
    assert.deepEqual(await matchedIds(page, xpath), expectedSimilarIds);
    assert.equal(await root.locator('#match-position').textContent(), '1/3');
    await highlighted(page);
  });

  await testStep('Esc 清除尚未完成的相似样本和高亮', async () => {
    await similar.click();
    await hoverToPick(firstSample);
    await firstSample.click(pickClick);
    await pickerSamples.first().waitFor();
    await page.keyboard.press('Escape');
    await picker.waitFor({state: 'hidden'});
    await input.waitFor();
    await resultSamples.first().waitFor({state: 'hidden'});
    await mask.waitFor({state: 'hidden'});
    await highlightsLayer(page).waitFor({state: 'detached'});

    await similar.click();
    await picker.getByText('请选择第一个样本', {exact: true}).waitFor();
    assert.equal(await pickerSamples.count(), 0);
    await hoverToPick(firstSample);
    await page.keyboard.press('Escape');
    await input.waitFor();
  });

  await testStep('单层跨来源 iframe 的双样本和结果沿用两行 XPath', async () => {
    await similar.click();
    assert.equal(await page.evaluate(() => document.activeElement?.id !== 'child-frame'), true);
    await hoverToPick(frame.locator('#similar-first'), frame);
    await frame.locator('#xpath-assistant-highlights [data-highlight="hover"]').waitFor({state: 'hidden'});
    await mask.waitFor();
    await frame.locator('#similar-first').click(pickClick);
    await pickerSamples.first().waitFor();
    const childSampleXPath = await pickerSamples.first().textContent();
    assert.match(childSampleXPath, /child-frame[^\n]*\n[^\n]*similar-first/);
    assert.equal(childSampleXPath.split('\n').length, 2);
    await mask.waitFor();
    assert.equal(await frame.locator('#xpath-assistant-highlights [data-picker-mask]').count(), 0);
    await firstSample.click(pickClick);
    await picker.getByText('请在第一个样本所在的文档中选择第二个样本。', {exact: true}).waitFor();
    assert.deepEqual(await pickerSamples.allTextContents(), [childSampleXPath]);
    await mask.waitFor();
    await frame.locator('#similar-second').click(pickClick);
    await input.waitFor();
    await mask.waitFor({state: 'hidden'});
    await resultSamples.nth(1).waitFor();
    const samples = await resultSamples.allTextContents();
    assert.equal(samples.length, 2);
    for (const [index, id] of expectedSimilarIds.slice(0, 2).entries()) {
      assert.equal(samples[index].split('\n').length, 2);
      assert.match(samples[index], /child-frame[^\n]*\n/);
      assert.ok(samples[index].includes(id));
    }
    const xpath = await input.inputValue();
    const lines = xpath.split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /child-frame/);
    assert.match(lines[1], /@data-testid/);
    assert.deepEqual(await matchedIds(frame, lines[1]), expectedSimilarIds);
    assert.equal(await root.locator('#match-position').textContent(), '1/3');
    await highlighted(frame);
  });

  await testStep('单点、多点拾取和子框架回传', async () => {
    await root.getByRole('button', { name: '拾取元素', exact: true }).click();
    await hoverToPick(page.locator('#first'));
    await page.locator('#first').click(pickClick);
    await highlighted(page);
    assert.equal(await highlightsLayer(page).evaluate((element) => element.getAnimations().length), 0);
    await input.waitFor();
    assert.match(await input.inputValue(), /first/);

    await root.getByRole('button', { name: '拾取多个', exact: true }).click();
    await hoverToPick(page.locator('#first'));
    await page.locator('#first').click(pickClick);
    await page.locator('#second').click(pickClick);
    await page.keyboard.press('Escape');
    await input.waitFor();
    await root.getByText(/2\s*条|1\s*\/\s*2/).first().waitFor();

    await root.getByRole('button', { name: '拾取元素', exact: true }).click();
    await hoverToPick(frame.locator('#child'), frame);
    await frame.locator('#child').click(pickClick);
    await highlighted(frame);
    await input.waitFor();
    assert.match(await input.inputValue(), /child-frame[^\n]*\n.*child/);
  });

  await testStep('分析提示词与面板内参考、帮助和关于作者', async () => {
    const xpath = await input.inputValue();
    const position = root.locator('#match-position');
    const source = root.locator('pre[aria-label="当前节点源码"]');
    const matchedPosition = await position.textContent();
    const matchedSource = await source.textContent();
    assert.equal(matchedPosition, '1/1');
    await root.getByRole('button', { name: '复制 AI 提示词', exact: true }).click();
    await root.getByText(/已复制.*AI 提示词.*字符/).waitFor();
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(clipboard, /child-frame/);
    assert.match(clipboard, /<button id="child"/);

    const tabsBefore = await browserTabState();
    const reference = root.locator('#examples-section');
    const search = reference.locator('#sample-search');
    await root.getByRole('tab', { name: 'XPath 参考', exact: true }).click();
    await reference.waitFor();
    await input.waitFor({state: 'hidden'});
    await search.fill('sibling');
    await reference.locator('#example-list').getByText(/following-sibling/).first().waitFor();
    await reference.getByRole('button', { name: '复制示例：查找紧随标签的输入框', exact: true }).click();
    await root.getByRole('status').filter({hasText: /^已复制 XPath。$/}).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
      "//label[@for='email']/following-sibling::input[1]");

    await root.getByRole('tab', { name: '使用方法', exact: true }).click();
    await root.locator('#help-section').waitFor();
    await reference.waitFor({state: 'hidden'});
    const authorTab = root.getByRole('tab', { name: '关于作者', exact: true });
    await authorTab.click();
    const about = root.locator('#about-section');
    await about.waitFor();
    await about.locator('a[href="https://github.com/cxk-lc"]').waitFor();
    await about.getByRole('button', { name: '复制作者链接', exact: true }).click();
    await root.getByRole('status').filter({hasText: /^已复制作者链接。$/}).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://github.com/cxk-lc');
    assert.deepEqual(await browserTabState(), tabsBefore);

    await authorTab.press('ArrowRight');
    const selectedQuery = root.getByRole('tab', { name: '查询', exact: true, selected: true });
    await selectedQuery.waitFor();
    assert.equal(await selectedQuery.evaluate((tab) => tab === tab.getRootNode().activeElement), true);
    await selectedQuery.press('ArrowLeft');
    await about.waitFor();
    assert.equal(await authorTab.evaluate((tab) => tab === tab.getRootNode().activeElement), true);

    await root.getByRole('tab', { name: 'XPath 参考', exact: true }).click();
    await search.waitFor();
    assert.equal(await search.inputValue(), 'sibling');
    await root.getByRole('tab', { name: '查询', exact: true }).click();
    await input.waitFor();
    assert.equal(await input.inputValue(), xpath);
    assert.equal(await position.textContent(), matchedPosition);
    assert.equal(await source.textContent(), matchedSource);
    await highlighted(frame);
  });

  await testStep('面板拖动、缩放、缩小视口和布局恢复', async () => {
    const xpath = await input.inputValue();
    const initial = await panel.boundingBox();
    const header = await root.getByRole('heading', { name: 'XPath 助手', exact: true }).boundingBox();
    await drag(header.x + 8, header.y + 8, -90, 30);
    const moved = await panel.boundingBox();
    assert.ok(moved.x < initial.x - 50);
    const resize = await root.locator('.resize').boundingBox();
    await drag(resize.x + 5, resize.y + 5, -44, -36);
    const resized = await panel.boundingBox();
    assert.ok(resized.width < moved.width - 20);
    await collapse.click();
    await page.setViewportSize({width: 520, height: 520});
    await expand.click();
    const clamped = await panel.boundingBox();
    assert.ok(clamped.x >= 0 && clamped.y >= 0 && clamped.x + clamped.width <= 520 && clamped.y + clamped.height <= 520);
    await page.setViewportSize({width: 1150, height: 850});
    await toggle(worker);
    await root.waitFor({ state: 'detached' });
    await toggle(worker);
    await input.waitFor();
    assert.equal(await input.inputValue(), xpath);
    assert.equal(Math.round((await panel.boundingBox()).width), Math.round(resized.width));
  });

  await testStep('严格 CSP 页面仍可打开面板并查询', async () => {
    const strict = await serve('<!doctype html><p id="target">严格 CSP 测试节点</p>', {
      'Content-Security-Policy': "default-src 'none'; script-src 'none'; style-src 'none'; connect-src 'none'",
    });
    t.after(() => strict.server.close());
    await page.goto(strict.url);
    assert.deepEqual(await toggle(worker), {ok: true});
    await input.fill('//*[@id="target"]');
    await execute.click();
    await highlighted(page);
    await input.waitFor();
    await root.getByText('严格 CSP 测试节点', { exact: true }).waitFor();
  });

  async function hoverToPick(target, pageOrFrame = page) {
    await page.keyboard.down('Control');
    try {
      await target.hover();
      const outline = await highlighted(pageOrFrame, 'hover');
      assert.equal(await highlightsLayer(pageOrFrame).evaluate((element) => element.getAnimations().length), 0);
      return await outlineStyle(outline);
    } finally {
      await page.keyboard.up('Control');
    }
  }

  async function staysCollapsed(timeout = 400) {
    await expand.waitFor();
    await assert.rejects(input.waitFor({state: 'visible', timeout}), {name: 'TimeoutError'});
  }

  async function drag(x, y, dx, dy) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, {steps: 8});
    await page.mouse.up();
  }

  async function browserTabState() {
    return worker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      return {
        count: tabs.length,
        active: tabs.filter((tab) => tab.active).map((tab) => tab.id).sort((a, b) => a - b),
      };
    });
  }

  async function testStep(name, run) {
    await run();
    t.diagnostic(name);
  }
});
