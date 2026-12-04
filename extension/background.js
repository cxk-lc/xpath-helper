const tabOperations = new Map();
const panelCommands = new Set([
  'xpath:query', 'xpath:focus', 'xpath:clear', 'xpath:picker-start', 'xpath:picker-stop',
]);
const pickerCommands = new Set([
  'xpath:frame-picked', 'xpath:frame-picker-ended', 'xpath:frame-picker-wrong-document', 'xpath:frame-picker-modifier',
]);

function queueTabOperation(tabId, task) {
  const pending = tabOperations.get(tabId) || Promise.resolve();
  const result = pending.catch(() => {}).then(task);
  tabOperations.set(tabId, result);
  const release = () => {
    if (tabOperations.get(tabId) === result) tabOperations.delete(tabId);
  };
  result.then(release, release);
  return result;
}

function pickerKey(tabId) {
  return `xpath-picker-${tabId}`;
}

async function availableFrames(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({tabId});
  return (frames || []).filter(frame => !frame.documentLifecycle || frame.documentLifecycle === 'active')
    .sort((first, second) => first.frameId - second.frameId);
}

function targetFrame(frame) {
  return frame.documentId ? {documentId: frame.documentId} : {frameId: frame.frameId};
}

async function sendFrame(tabId, frame, message, canInject = false) {
  try {
    return await chrome.tabs.sendMessage(tabId, message, targetFrame(frame)) ||
      {ok: false, error: '当前框架未响应'};
  } catch {
    if (canInject && /^https?:/.test(frame.url || '')) {
      try {
        await chrome.scripting.executeScript({target: {tabId, frameIds: [frame.frameId]}, files: ['frame.js']});
        return await sendFrame(tabId, frame, message);
      } catch {
        // Browser site permissions and navigation may prevent frame access.
      }
    }
    return {ok: false, error: '当前框架不可访问或已导航'};
  }
}

async function broadcastFrames(tabId, frames, message) {
  return Promise.all(frames.map(frame => sendFrame(tabId, frame, message)));
}

async function togglePanel(tab) {
  if (!Number.isInteger(tab?.id)) return {ok: false, error: '没有可用标签页'};
  const message = {type: 'xpath:toggle'};
  try {
    return await chrome.tabs.sendMessage(tab.id, message, {frameId: 0}) || {ok: true};
  } catch {
    try {
      await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['frame.js', 'panel.js']});
      return await chrome.tabs.sendMessage(tab.id, message, {frameId: 0}) || {ok: true};
    } catch {
      return {ok: false, error: '此页面无法加载 XPath 助手'};
    }
  }
}

chrome.action.onClicked.addListener(tab => { void togglePanel(tab); });

function queryFailure(error, failures = []) {
  return {ok: false, error, matches: [], failures};
}

async function iframePath(tabId, frames, child, scroll = false) {
  const parent = frames.find(frame => frame.frameId === child.parentFrameId);
  if (!parent) return '';
  const response = await sendFrame(tabId, parent, {type: 'xpath:frame-locate-iframe', url: child.url, scroll});
  return response.ok ? response.xpath : '';
}

function addFramePath(node, prefix) {
  return node && prefix ? {...node, xpath: `${prefix}\n${node.xpath}`} : node;
}

function identifyMatches(matches, frame, prefix) {
  return matches.map(match => {
    if (prefix && match.snapshot) {
      match.snapshot = addFramePath(match.snapshot, prefix);
      match.snapshot.ancestors = match.snapshot.ancestors.map(node => addFramePath(node, prefix));
      match.snapshot.children = match.snapshot.children.map(node => addFramePath(node, prefix));
    }
    return {...match, frameId: frame.frameId, frameUrl: frame.url};
  });
}

async function clearFrames(tabId, frames) {
  await chrome.storage.session.remove(pickerKey(tabId));
  await broadcastFrames(tabId, frames, {type: 'xpath:frame-clear'});
  return {ok: true};
}

async function queryFrames(tabId, {xpath: source, queryId}, requester) {
  const frames = await availableFrames(tabId);
  await clearFrames(tabId, frames);
  const lines = typeof source === 'string' ? source.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : [];
  if (!lines.length) return queryFailure('请输入 XPath');
  if (lines.length > 2 || lines.includes('#shadow-root')) return queryFailure('分行查询支持两行 XPath，第一行定位 iframe，第二行定位内部节点');
  const [first, second] = lines;
  let targets = frames.map(frame => ({frame}));
  const failures = [];
  if (second) {
    const top = frames.find(frame => frame.frameId === 0);
    if (!top) return queryFailure('当前页面不可访问');
    const selection = await sendFrame(tabId, top, {type: 'xpath:frame-select-iframes', xpath: first}, true);
    if (!selection.ok) return queryFailure(selection.error);
    const childFrames = frames.filter(frame => frame.parentFrameId === 0);
    const selected = new Map();
    for (const iframe of selection.iframes) {
      const options = childFrames.filter(child => iframe.urls.some(url => url.split('#', 1)[0] === child.url.split('#', 1)[0]));
      if (options.length === 1) selected.set(options[0].frameId, {frame: options[0], prefix: iframe.xpath});
      else failures.push({frameId: 0, error: '未能唯一定位所选 iframe 的内部文档'});
    }
    targets = [...selected.values()];
    if (!targets.length && failures.length) return queryFailure(failures[0].error, failures);
  } else if (!targets.length) {
    return queryFailure('当前页面不可访问');
  }

  const responses = await Promise.all(targets.map(async ({frame, prefix}) => {
    const result = await sendFrame(tabId, frame, {type: 'xpath:frame-query', xpath: second || first}, true);
    if (!result.ok) return {error: {frameId: frame.frameId, error: result.error}};
    const framePrefix = prefix || (frame.parentFrameId === 0 && result.matches.length ? await iframePath(tabId, frames, frame) : '');
    return {frame, matches: identifyMatches(result.matches, frame, framePrefix)};
  }));
  const matches = [];
  const matchedFrames = [];
  let successfulFrames = 0;
  for (const result of responses) {
    if (result.error) failures.push(result.error);
    else {
      successfulFrames += 1;
      if (result.matches.length) matchedFrames.push(result.frame);
      for (const match of result.matches) matches.push(match);
    }
  }
  if (failures.length && !successfulFrames) return queryFailure(failures[0].error, failures);
  if (matchedFrames.length) {
    void broadcastFrames(tabId, matchedFrames, {type: 'xpath:frame-flash'})
      .then(() => sendFrame(tabId, requester, {type: 'xpath:flash-ended', queryId}));
  }
  return {ok: true, matches, failures};
}

async function focusMatch(tabId, frameId, index) {
  const frames = await availableFrames(tabId);
  const target = frames.find(frame => frame.frameId === frameId);
  if (!target) return {ok: false, error: '当前结果已失效，请重新执行 XPath'};
  if (target.parentFrameId === 0) await iframePath(tabId, frames, target, true);
  const response = await sendFrame(tabId, target, {type: 'xpath:frame-focus', index});
  if (response.ok) {
    await broadcastFrames(tabId, frames.filter(frame => frame !== target), {type: 'xpath:frame-unfocus'});
  }
  return response;
}

async function startPicker(tabId, mode) {
  if (!['single', 'multi', 'similar'].includes(mode)) return {ok: false, error: '未知拾取模式'};
  const frames = await availableFrames(tabId);
  await clearFrames(tabId, frames);
  const id = crypto.randomUUID();
  const key = pickerKey(tabId);
  await chrome.storage.session.set({[key]: {id, mode}});
  const responses = await Promise.all(frames.map(async frame => {
    const result = await sendFrame(tabId, frame, {type: 'xpath:frame-picker-start', id, mode}, true);
    return {frameId: frame.frameId, ...result};
  }));
  const failures = responses.filter(response => !response.ok);
  const ok = responses.some(response => response.ok);
  if (!ok) await chrome.storage.session.remove(key);
  return {ok, failures, error: ok ? undefined : '当前页面不可拾取'};
}

async function stopPicker(tabId, frames) {
  await chrome.storage.session.remove(pickerKey(tabId));
  await broadcastFrames(tabId, frames, {type: 'xpath:frame-picker-stop'});
  return {ok: true};
}

async function forwardPicker(tabId, message, sender) {
  const key = pickerKey(tabId);
  const {[key]: session} = await chrome.storage.session.get(key);
  if (!session || session.id !== message.id) return {ok: false};
  const frames = await availableFrames(tabId);
  const top = frames.find(frame => frame.frameId === 0);
  if (!top) return stopPicker(tabId, frames);
  if (message.type === 'xpath:frame-picker-ended') {
    await stopPicker(tabId, frames);
    return sendFrame(tabId, top, {type: 'xpath:picker-ended'});
  }

  const frame = frames.find(item => item.frameId === sender.frameId && (!sender.documentId || item.documentId === sender.documentId));
  if (!frame) return {ok: false};
  if (message.type === 'xpath:frame-picker-modifier') {
    if (typeof message.ctrlKey !== 'boolean') return {ok: false};
    await broadcastFrames(tabId, frames.filter(other => other.frameId !== frame.frameId), {
      type: message.type, id: session.id, ctrlKey: message.ctrlKey,
    });
    return {ok: true};
  }
  const outsideSampleDocument = session.frameId !== undefined && (
    session.frameId !== frame.frameId || (session.documentId && session.documentId !== frame.documentId)
  );
  if (outsideSampleDocument || message.type === 'xpath:frame-picker-wrong-document') {
    if (session.mode === 'similar' && outsideSampleDocument) {
      return sendFrame(tabId, top, {
        type: 'xpath:picked', mode: 'similar', done: false,
        warning: '请在第一个样本所在的文档中选择第二个样本。',
      });
    }
    return {ok: false};
  }
  const prefix = frame.parentFrameId === 0 ? await iframePath(tabId, frames, frame) : '';
  const pathInTab = xpath => prefix && xpath ? `${prefix}\n${xpath}` : xpath;
  if ((session.mode === 'multi' || session.mode === 'similar') && session.frameId === undefined) {
    const locked = {...session, frameId: frame.frameId};
    if (session.mode === 'similar' && frame.documentId) locked.documentId = frame.documentId;
    await chrome.storage.session.set({[key]: locked});
    await broadcastFrames(tabId, frames.filter(item => item !== frame), {type: 'xpath:frame-picker-lock'});
  }
  if (message.done) await stopPicker(tabId, frames);
  return sendFrame(tabId, top, {
    type: 'xpath:picked',
    mode: session.mode,
    xpath: pathInTab(message.xpath),
    matches: identifyMatches(message.matches ?? [], frame, prefix),
    candidates: message.candidates?.map(pathInTab),
    samplePaths: message.samplePaths?.map(pathInTab),
    warning: message.warning,
    commonAncestor: addFramePath(message.commonAncestor, prefix),
    done: Boolean(message.done),
  });
}

async function handlePanel(tabId, message, sender) {
  switch (message.type) {
    case 'xpath:query':
      return queryFrames(tabId, message, sender);
    case 'xpath:focus':
      return focusMatch(tabId, message.frameId, message.index);
    case 'xpath:clear':
      return clearFrames(tabId, await availableFrames(tabId));
    case 'xpath:picker-start':
      return startPicker(tabId, message.mode);
    case 'xpath:picker-stop':
      return stopPicker(tabId, await availableFrames(tabId));
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId) || sender.id !== chrome.runtime.id) return;
  const fromPanel = sender.frameId === 0 && panelCommands.has(message?.type);
  const fromPicker = pickerCommands.has(message?.type);
  if (!fromPanel && !fromPicker) return;
  queueTabOperation(tabId, () => fromPanel ? handlePanel(tabId, message, sender) : forwardPicker(tabId, message, sender))
    .then(respond, error => respond({ok: false, error: error.message || 'XPath 助手操作失败'}));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  void chrome.storage.session.remove(pickerKey(tabId));
});

chrome.webNavigation.onCommitted.addListener(({tabId, frameId, documentId}) => {
  const key = pickerKey(tabId);
  if (frameId === 0) {
    void chrome.storage.session.remove(key);
    return;
  }
  void queueTabOperation(tabId, async () => {
    const {[key]: session} = await chrome.storage.session.get(key);
    if (session?.mode !== 'similar' || session.frameId !== frameId || !session.documentId || session.documentId === documentId) return;
    const frames = await availableFrames(tabId);
    await stopPicker(tabId, frames);
    const top = frames.find(frame => frame.frameId === 0);
    if (top) await sendFrame(tabId, top, {type: 'xpath:picker-ended', warning: '样本文档已刷新，请重新开始拾取。'});
  }).catch(() => {});
});
