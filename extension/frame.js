(() => {
  if (globalThis.xpathAssistantFrameLoaded) return;
  globalThis.xpathAssistantFrameLoaded = true;

  const htmlNamespace = 'http://www.w3.org/1999/xhtml';
  const panelId = 'xpath-assistant-root';
  const panelMarker = Symbol.for('xpath-assistant-panel-host');
  const matchColor = '#2449dc';
  const matchFill = `${matchColor}14`;
  const elements = new Map();
  let nextIndex = 0;
  let activeElement = null;
  let hoverElement = null;
  let overlay = null;
  let pickerMask = null;
  let highlightLayer = null;
  let highlightFlash = null;
  let drawRequest = 0;
  let picker = null;
  let pageSnapshot = null;

  function withPageNodes(operation) {
    if (pageSnapshot) return operation();
    const panel = Array.from(document.querySelectorAll(`#${panelId}`)).find(node => node[panelMarker]);
    const focusedControl = panel?.shadowRoot?.activeElement;
    const detached = [];
    for (const host of [panel, overlay]) {
      if (!host?.isConnected) continue;
      detached.push({host, parent: host.parentNode, next: host.nextSibling});
      host.remove();
    }
    pageSnapshot = {paths: new WeakMap(), source: new WeakMap(), siblings: new WeakMap(), duplicateIds: null};
    try {
      return operation();
    } finally {
      for (const {host, parent, next} of detached.reverse()) {
        parent.insertBefore(host, next?.parentNode === parent ? next : null);
      }
      pageSnapshot = null;
      focusedControl?.focus({preventScroll: true});
    }
  }

  function literal(value) {
    if (!value.includes("'")) return `'${value}'`;
    if (!value.includes('"')) return `"${value}"`;
    return `concat(${value.split("'").map(part => `'${part}'`).join(', "\'", ')})`;
  }

  function tagTest(element) {
    return element.namespaceURI === htmlNamespace
      ? element.localName
      : `*[local-name()=${literal(element.localName)} and namespace-uri()=${literal(element.namespaceURI || '')}]`;
  }

  function matchingNodes(xpath) {
    return withPageNodes(() => evaluateNodes(xpath));
  }

  function evaluateNodes(xpath) {
    let compiled;
    try {
      compiled = document.createExpression(xpath, null);
    } catch (error) {
      throw new Error(`无效 XPath：${error.message}`);
    }
    let result;
    try {
      result = compiled.evaluate(document, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE);
    } catch (error) {
      const type = compiled.evaluate(document, XPathResult.ANY_TYPE).resultType;
      if ([XPathResult.NUMBER_TYPE, XPathResult.STRING_TYPE, XPathResult.BOOLEAN_TYPE].includes(type)) {
        throw new Error('请输入返回节点的 XPath');
      }
      throw error;
    }
    const nodes = [];
    for (let index = 0; index < result.snapshotLength; index += 1) {
      const node = result.snapshotItem(index);
      if (!isAssistantNode(node)) nodes.push(node);
    }
    return nodes;
  }

  function elementFor(node) {
    if (node.nodeType === Node.ELEMENT_NODE) return node;
    if (node.nodeType === Node.ATTRIBUTE_NODE) return node.ownerElement;
    return node.parentElement;
  }

  function isAssistantNode(node) {
    const element = elementFor(node);
    return Boolean(element && (element === overlay || element[panelMarker]));
  }

  function xpathFor(node) {
    if (!pageSnapshot) return withPageNodes(() => xpathFor(node));
    let xpath = pageSnapshot.paths.get(node);
    if (!xpath) {
      xpath = buildXPath(node);
      pageSnapshot.paths.set(node, xpath);
    }
    return xpath;
  }

  function isUniqueId(id) {
    if (!pageSnapshot.duplicateIds) {
      const seen = new Set();
      pageSnapshot.duplicateIds = new Set();
      for (const element of document.querySelectorAll('[id]')) {
        if (seen.has(element.id)) pageSnapshot.duplicateIds.add(element.id);
        seen.add(element.id);
      }
    }
    return !pageSnapshot.duplicateIds.has(id);
  }

  function siblingGroup(parent, selector) {
    let siblingGroups = pageSnapshot.siblings.get(parent);
    if (!siblingGroups) {
      siblingGroups = new Map();
      for (const sibling of parent.children) {
        const groupKey = tagTest(sibling);
        let group = siblingGroups.get(groupKey);
        if (!group) {
          group = new Map();
          siblingGroups.set(groupKey, group);
        }
        group.set(sibling, group.size + 1);
      }
      pageSnapshot.siblings.set(parent, siblingGroups);
    }
    return siblingGroups.get(selector);
  }

  function nodePosition(element, parent, selector) {
    if (!parent) return '';
    const group = siblingGroup(parent, selector);
    return group.size > 1 ? `[${group.get(element)}]` : '';
  }

  function buildXPath(node) {
    if (node.nodeType === Node.DOCUMENT_NODE) return '/';
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.id && isUniqueId(node.id)) return `//*[@id=${literal(node.id)}]`;
      const parent = node.parentElement;
      const selector = tagTest(node);
      return `${parent ? xpathFor(parent) : ''}/${selector}${nodePosition(node, parent, selector)}`;
    }
    if (node.nodeType === Node.ATTRIBUTE_NODE) {
      const attribute = /^[a-zA-Z_][\w.-]*$/.test(node.name) ? `@${node.name}` : `@*[name()=${literal(node.name)}]`;
      return `${xpathFor(node.ownerElement)}/${attribute}`;
    }
    const selector = {
      [Node.TEXT_NODE]: 'text()',
      [Node.CDATA_SECTION_NODE]: 'text()',
      [Node.COMMENT_NODE]: 'comment()',
      [Node.PROCESSING_INSTRUCTION_NODE]: 'processing-instruction()',
    }[node.nodeType] || 'node()';
    const siblings = [...node.parentNode.childNodes].filter(sibling => {
      if (selector === 'text()') return [Node.TEXT_NODE, Node.CDATA_SECTION_NODE].includes(sibling.nodeType);
      return selector === 'node()' || sibling.nodeType === node.nodeType;
    });
    const position = siblings.length > 1 ? `[${siblings.indexOf(node) + 1}]` : '';
    const parentXPath = node.parentNode === document ? '' : xpathFor(node.parentNode);
    return `${parentXPath}/${selector}${position}`;
  }

  function clip(value, length) {
    return value.length > length ? `${value.slice(0, length)}…` : value;
  }

  function labelFor(node) {
    if (node.nodeType === Node.ATTRIBUTE_NODE) return `@${node.name}`;
    if (node.nodeType !== Node.ELEMENT_NODE) return node.nodeName;
    const tag = node.localName;
    if (node.id) return `${tag}#${clip(node.id, 60)}`;
    const classes = [...node.classList].slice(0, 2).map(value => `.${clip(value, 30)}`);
    return `${tag}${classes.join('')}`;
  }

  function htmlFor(node, limit = 3000) {
    if (!node || isAssistantNode(node)) return '';
    let source = pageSnapshot.source.get(node);
    if (source === undefined) {
      source = node.nodeType === Node.DOCUMENT_NODE ? node.documentElement?.outerHTML ?? '' : node.outerHTML ?? node.nodeValue ?? '';
      source = clip(source, 3000);
      pageSnapshot.source.set(node, source);
    }
    return clip(source, limit);
  }

  function describeNode(node, limit) {
    return { xpath: xpathFor(node), label: labelFor(node), html: htmlFor(node, limit) };
  }

  function snapshotFor(node) {
    const ancestors = [];
    const parent = node.nodeType === Node.ATTRIBUTE_NODE ? node.ownerElement : node.parentElement;
    for (let item = parent; item && ancestors.length < 8; item = item.parentElement) {
      ancestors.unshift(describeNode(item, 360));
    }
    const container = elementFor(node);
    const children = node.children ? Array.from(node.children).filter(child => !isAssistantNode(child)).slice(0, 18) : [];
    return {
      ...describeNode(node),
      title: document.title,
      url: location.href,
      ancestors,
      children: children.map(child => describeNode(child, 640)),
      parentHTML: htmlFor(parent),
      previousHTML: htmlFor(container?.previousElementSibling ?? node.previousSibling, 1200),
      nextHTML: htmlFor(container?.nextElementSibling ?? node.nextSibling, 1200),
    };
  }

  function replaceMatches(nodes) {
    highlightFlash?.cancel();
    highlightFlash = null;
    elements.clear();
    activeElement = null;
    return nodes.map(node => {
      const index = nextIndex;
      nextIndex += 1;
      elements.set(index, elementFor(node));
      return {
        index,
        label: labelFor(node),
        preview: clip((node.nodeValue ?? node.textContent ?? '').trim().replace(/\s+/g, ' '), 140),
        kind: node.nodeType === Node.ELEMENT_NODE ? 'element' : node.nodeType === Node.ATTRIBUTE_NODE ? 'attribute' : node.nodeName,
        snapshot: snapshotFor(node),
      };
    });
  }

  function drawHighlights() {
    if (drawRequest) cancelAnimationFrame(drawRequest);
    drawRequest = 0;
    const sample = picker?.sample?.node;
    const showMask = picker && window.top === window;
    if (!showMask) pickerMask?.remove();
    if (!showMask && !elements.size && !hoverElement && !sample?.isConnected) {
      overlay?.remove();
      return;
    }
    if (!overlay) {
      overlay = document.createElement('xpath-assistant-highlights');
      overlay.id = 'xpath-assistant-highlights';
      overlay.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important';
      highlightLayer = document.createElement('div');
      highlightLayer.dataset.highlightLayer = '';
      overlay.attachShadow({mode: 'open'}).append(highlightLayer);
    }
    if (showMask && !pickerMask?.parentNode) {
      pickerMask ??= document.createElement('div');
      pickerMask.dataset.pickerMask = '';
      pickerMask.style.cssText = `position:fixed;inset:0;background:${matchFill};pointer-events:none`;
      highlightLayer.before(pickerMask);
    }
    if (!overlay.isConnected) document.documentElement.append(overlay);
    const outlines = document.createDocumentFragment();
    const visibleElements = new Set(elements.values());
    if (sample?.isConnected) visibleElements.add(sample);
    if (hoverElement) visibleElements.add(hoverElement);
    for (const element of visibleElements) {
      if (!element?.isConnected) continue;
      const {left, top, right, bottom, width, height} = element.getBoundingClientRect();
      if (!width || !height || right < 0 || bottom < 0 || left > innerWidth || top > innerHeight) continue;
      const kind = element === hoverElement ? 'hover' : element === activeElement ? 'active' : 'match';
      const color = kind === 'hover' ? '#b45309' : matchColor;
      const line = kind === 'active' ? '5px solid' : kind === 'hover' ? '3px dashed' : '4px solid';
      const outline = document.createElement('div');
      outline.dataset.highlight = kind;
      outline.style.cssText = `position:fixed;box-sizing:border-box;pointer-events:none;border:${line} ${color};border-radius:3px;left:${left}px;top:${top}px;width:${width}px;height:${height}px;background:${kind === 'hover' ? '#f59e0b20' : matchFill}`;
      outlines.append(outline);
    }
    highlightLayer.replaceChildren(outlines);
  }

  function scheduleHighlights() {
    if (!drawRequest && (elements.size || hoverElement || picker?.sample)) drawRequest = requestAnimationFrame(drawHighlights);
  }

  async function flashHighlights() {
    if (!highlightLayer?.isConnected || !elements.size) return {ok: true};
    highlightFlash?.cancel();
    highlightFlash = highlightLayer.animate([
      {opacity: 1, easing: 'step-end'},
      {opacity: 0.2, offset: 0.5},
      {opacity: 0.2},
    ], {duration: 500, iterations: 3});
    await highlightFlash.finished.catch(() => {});
    return {ok: true};
  }

  window.addEventListener('scroll', scheduleHighlights, {capture: true, passive: true});
  window.addEventListener('resize', scheduleHighlights, {passive: true});

  function iframeDescriptor(element) {
    return {xpath: xpathFor(element), urls: iframeUrls(element)};
  }

  function iframeUrls(element) {
    let documentUrl;
    try {
      documentUrl = element.contentDocument?.URL;
    } catch {
      // Cross-origin frames expose their declared source instead of their document URL.
    }
    return [...new Set([documentUrl, element.hasAttribute('srcdoc') ? 'about:srcdoc' : element.src || 'about:blank'].filter(Boolean))];
  }

  function normalizeUrl(value) {
    return value?.split('#', 1)[0];
  }

  function locateIframe(url, scroll) {
    const urlKey = normalizeUrl(url);
    const candidates = Array.from(document.querySelectorAll('iframe,frame')).filter(element =>
      iframeUrls(element).some(candidate => normalizeUrl(candidate) === urlKey));
    if (candidates.length !== 1) return {ok: false, error: '无法唯一定位 iframe 外框'};
    if (scroll) candidates[0].scrollIntoView({block: 'center', inline: 'nearest'});
    return {ok: true, xpath: xpathFor(candidates[0])};
  }

  function sharedAncestor(nodes) {
    let parent = nodes[0]?.parentElement;
    while (parent && !nodes.every(node => parent.contains(node))) parent = parent.parentElement;
    return parent;
  }

  function classPredicate(value) {
    return `contains(concat(' ', normalize-space(@class), ' '), ${literal(` ${value} `)})`;
  }

  function sameNodeSet(xpath, nodes) {
    const found = matchingNodes(xpath);
    const selected = new Set(nodes);
    return found.length === nodes.length && found.every(node => selected.has(node));
  }

  function multiCandidates(nodes, ancestor) {
    if (!nodes.length) return [];
    if (nodes.length === 1) return [xpathFor(nodes[0])];
    const sample = nodes[0];
    const union = nodes.map(xpathFor).join(' | ');
    if (!ancestor || nodes.some(node => tagTest(node) !== tagTest(sample))) return [union];
    const selector = `${xpathFor(ancestor)}${nodes.every(node => node.parentElement === ancestor) ? '/' : '//'}${tagTest(sample)}`;
    const sharedClasses = Array.from(sample.classList).filter(value => nodes.every(node => node.classList.contains(value)));
    const candidates = [selector, ...sharedClasses.map(value => `${selector}[${classPredicate(value)}]`)];
    if (sharedClasses.length > 1) candidates.push(`${selector}[${sharedClasses.map(classPredicate).join(' and ')}]`);
    return [...new Set([...candidates.filter(candidate => sameNodeSet(candidate, nodes)), union])];
  }

  function pathBelow(node, ancestor) {
    const path = [];
    for (let element = node; element !== ancestor; element = element.parentElement) path.push(element);
    return path.reverse();
  }

  function commonAttributePredicates(first, second, names) {
    const predicates = [];
    for (const name of names) {
      const value = first.getAttribute(name);
      if (value && value === second.getAttribute(name)) predicates.push(`@${name}=${literal(value)}`);
    }
    return predicates;
  }

  function similarStep(first, second) {
    const selector = tagTest(first);
    const firstGroup = siblingGroup(first.parentElement, selector);
    const secondGroup = siblingGroup(second.parentElement, selector);
    const position = firstGroup.get(first);
    // Evaluate the shared position among same-tag siblings before applying other filters.
    const index = position === secondGroup.get(second) && (firstGroup.size > 1 || secondGroup.size > 1) ? `[${position}]` : '';
    const stable = commonAttributePredicates(first, second, ['data-action', 'data-testid']);
    const sharedClasses = Array.from(first.classList).filter(value => second.classList.contains(value)).sort();
    const traits = [...commonAttributePredicates(first, second, ['role']), ...sharedClasses.map(classPredicate)];
    const structure = `/${selector}${index}`;
    return {structure, stable, traits};
  }

  function similarResult(first, second) {
    if (first.contains(second) || second.contains(first)) return null;
    const ancestor = sharedAncestor([first, second]);
    if (!ancestor) return null;
    const left = pathBelow(first, ancestor);
    const right = pathBelow(second, ancestor);
    if (left.length !== right.length || left.some((element, index) => tagTest(element) !== tagTest(right[index]))) return null;

    const steps = left.map((element, index) => similarStep(element, right[index]));
    const prefix = xpathFor(ancestor);
    const build = (predicatesFor) => prefix + steps.map(step => {
      const predicates = predicatesFor(step);
      return step.structure + (predicates.length ? `[${predicates.join(' and ')}]` : '');
    }).join('');
    const candidates = new Set([
      build(step => step.stable.length ? step.stable : step.traits),
      build(step => step.traits),
      build(() => []),
    ]);
    for (const xpath of candidates) {
      let nodes;
      try {
        nodes = matchingNodes(xpath);
      } catch {
        continue;
      }
      if (nodes.includes(first) && nodes.includes(second)) {
        return {xpath, matches: replaceMatches(nodes), commonAncestor: describeNode(ancestor, 900)};
      }
    }
    return null;
  }

  function setHover(element) {
    if (hoverElement === element) return;
    hoverElement = element;
    scheduleHighlights();
    if (!elements.size && !hoverElement && !picker?.sample) drawHighlights();
  }

  function targetFrom(event) {
    if (!(event.target instanceof Element)) return null;
    return isAssistantNode(event.target) ? null : event.target;
  }

  function stopPicking() {
    if (!picker) return;
    picker.events.abort();
    picker = null;
    hoverElement = null;
    drawHighlights();
  }

  function forwardPick(data) {
    void chrome.runtime.sendMessage(data).catch(() => {
      // The page or extension may have been reloaded since picker start.
    });
  }

  function selectSimilar(node, current) {
    const {id, sample} = current;
    const message = {type: 'xpath:frame-picked', id, matches: [], done: false};
    if (!sample?.node.isConnected) {
      const path = xpathFor(node);
      current.sample = {node, path};
      setHover(null);
      drawHighlights();
      forwardPick({...message, samplePaths: [path]});
      return;
    }
    if (node === sample.node) {
      forwardPick({...message, warning: '请选择一个不同的元素作为第二个样本。'});
      return;
    }

    const {result, samplePaths} = withPageNodes(() => ({
      samplePaths: [sample.path, xpathFor(node)],
      result: similarResult(sample.node, node),
    }));
    if (!result) {
      setHover(null);
      drawHighlights();
      forwardPick({...message, samplePaths, warning: '两个样本的结构无法对齐，请重新选择第二个样本。'});
      return;
    }
    stopPicking();
    forwardPick({...message, ...result, samplePaths, done: true});
  }

  function isPickerSelection(event) {
    return event.ctrlKey && event.button === 0;
  }

  function updatePickerHover(ctrlKey) {
    const node = picker.pointerTarget;
    const selected = picker.selected.has(node) || picker.sample?.node === node;
    setHover(ctrlKey && picker.selectable && !selected ? node : null);
  }

  function updatePickerModifier(ctrlKey) {
    updatePickerHover(ctrlKey);
    forwardPick({type: 'xpath:frame-picker-modifier', id: picker.id, ctrlKey});
  }

  function selectFromPicker(event) {
    if (!isPickerSelection(event)) return;
    const node = targetFrom(event);
    if (!node) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!picker.selectable) {
      if (picker.mode === 'similar') forwardPick({type: 'xpath:frame-picker-wrong-document', id: picker.id});
      return;
    }
    if (picker.mode === 'similar') {
      selectSimilar(node, picker);
      return;
    }
    const {id, mode, selected} = picker;
    if (mode === 'multi') {
      if (selected.has(node)) selected.delete(node);
      else selected.add(node);
      const result = withPageNodes(() => {
        const nodes = [...selected].filter(item => item.isConnected);
        const ancestor = sharedAncestor(nodes);
        const candidates = multiCandidates(nodes, ancestor);
        return {
          xpath: candidates[0] ?? '', matches: replaceMatches(nodes), candidates,
          commonAncestor: ancestor ? describeNode(ancestor, 900) : undefined,
        };
      });
      setHover(null);
      drawHighlights();
      forwardPick({type: 'xpath:frame-picked', id, ...result, done: false});
      return;
    }

    stopPicking();
    const result = withPageNodes(() => ({xpath: xpathFor(node), matches: replaceMatches([node])}));
    drawHighlights();
    forwardPick({type: 'xpath:frame-picked', id, ...result, done: true});
  }

  function startPicking(id, mode) {
    stopPicking();
    const events = new AbortController();
    picker = {id, mode, selected: new Set(), events, selectable: true, pointerTarget: null};
    drawHighlights();
    const options = {capture: true, signal: events.signal};
    window.addEventListener('pointermove', event => {
      picker.pointerTarget = targetFrom(event);
      updatePickerHover(event.ctrlKey);
    }, options);
    window.addEventListener('pointerout', event => {
      if (event.relatedTarget) return;
      picker.pointerTarget = null;
      setHover(null);
    }, options);
    for (const type of ['pointerdown', 'pointerup']) {
      window.addEventListener(type, event => {
        if (isPickerSelection(event) && targetFrom(event)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, options);
    }
    window.addEventListener('click', selectFromPicker, options);
    window.addEventListener('keydown', event => {
      if (event.key === 'Control' && !event.repeat) updatePickerModifier(event.ctrlKey);
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stopPicking();
      forwardPick({type: 'xpath:frame-picker-ended', id});
    }, options);
    window.addEventListener('keyup', event => {
      if (event.key === 'Control') updatePickerModifier(event.ctrlKey);
    }, options);
    window.addEventListener('blur', () => setHover(null), {signal: events.signal});
  }

  function handleFrameMessage(message) {
    switch (message.type) {
      case 'xpath:frame-query': {
        const matches = withPageNodes(() => replaceMatches(matchingNodes(message.xpath)));
        drawHighlights();
        return {ok: true, matches};
      }
      case 'xpath:frame-select-iframes': return withPageNodes(() => {
        const nodes = matchingNodes(message.xpath);
        const frames = nodes.filter(node => node.localName === 'iframe' || node.localName === 'frame');
        if (nodes.length && !frames.length) return {ok: false, error: '第一行 XPath 需要定位 iframe'};
        return {ok: true, iframes: frames.map(iframeDescriptor)};
      });
      case 'xpath:frame-locate-iframe':
        return locateIframe(message.url, message.scroll);
      case 'xpath:frame-focus': {
        if (!elements.has(message.index)) return {ok: false, error: '当前结果已失效，请重新执行 XPath'};
        activeElement = elements.get(message.index);
        if (activeElement && !activeElement.isConnected) return {ok: false, error: '该节点已离开页面，请重新执行 XPath'};
        activeElement?.scrollIntoView({block: 'center', inline: 'nearest'});
        drawHighlights();
        return {ok: true};
      }
      case 'xpath:frame-unfocus':
        if (activeElement) {
          activeElement = null;
          drawHighlights();
        }
        return {ok: true};
      case 'xpath:frame-clear':
        stopPicking();
        replaceMatches([]);
        drawHighlights();
        return {ok: true};
      case 'xpath:frame-picker-start':
        startPicking(message.id, message.mode);
        return {ok: true};
      case 'xpath:frame-picker-stop':
        stopPicking();
        return {ok: true};
      case 'xpath:frame-picker-modifier':
        if (picker?.id === message.id) updatePickerHover(message.ctrlKey);
        return {ok: true};
      case 'xpath:frame-picker-lock':
        if (picker) {
          picker.selectable = false;
          picker.selected.clear();
          picker.sample = undefined;
          setHover(null);
          replaceMatches([]);
          drawHighlights();
        }
        return {ok: true};
      default:
        return undefined;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !message.type?.startsWith('xpath:frame-')) return;
    if (message.type === 'xpath:frame-flash') {
      flashHighlights().then(respond, () => respond({ok: false, error: '无法播放高亮动画'}));
      return true;
    }
    try {
      const result = handleFrameMessage(message);
      if (result !== undefined) respond(result);
    } catch (error) {
      respond({ok: false, error: error.message || '页面 XPath 操作失败'});
    }
  });
})();
