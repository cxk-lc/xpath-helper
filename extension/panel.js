(() => {
  "use strict";

  if (window !== window.top || globalThis.xpathAssistantPanelLoaded) return;
  globalThis.xpathAssistantPanelLoaded = true;

  const DEFAULT_QUERY = "//a[@href]";
  const MODES = {single: "拾取元素", multi: "拾取多个", similar: "拾取相似"};
  const GAP = 8;
  const BALL_SIZE = 48;
  const AUTO_EXPAND_DELAY_MS = 500;
  let view;
  let toolbarQueue = Promise.resolve();
  let styles;
  let nextQueryId = 0;

  function element(tag, properties = {}, ...children) {
    const node = document.createElement(tag);
    Object.assign(node, properties);
    node.append(...children);
    return node;
  }

  function button(text, action, label = text, className = "") {
    const control = element("button", {type: "button", className, title: label}, text);
    control.setAttribute("aria-label", label);
    control.addEventListener("click", action);
    return control;
  }

  function region(tag, label, className, ...children) {
    const node = element(tag, {className}, ...children);
    node.setAttribute("aria-label", label);
    return node;
  }

  function send(type, details = {}) {
    return chrome.runtime.sendMessage({type: `xpath:${type}`, ...details})
      .catch(() => ({ok: false, error: "扩展连接已中断，请刷新页面后重试。"}));
  }

  function save(data) {
    void chrome.storage.local.set(data).catch(() => {});
  }

  function loadStyles() {
    styles ??= Promise.all(["panel.css", "reference.css"].map(async (file) => {
      const response = await fetch(chrome.runtime.getURL(file));
      if (!response.ok) throw new Error("无法加载面板样式。");
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(await response.text());
      return sheet;
    })).catch((error) => {
      styles = undefined;
      throw error;
    });
    return styles;
  }

  function setStatus(current, text, level = "info") {
    current.refs.status.textContent = text;
    current.refs.status.dataset.level = level;
    current.refs.ball.title = text ? `展开 XPath 助手 · ${text}` : "展开 XPath 助手";
  }

  function sizeInViewport() {
    return {
      width: Math.max(0, window.innerWidth - GAP * 2),
      height: Math.max(0, window.innerHeight - GAP * 2),
    };
  }

  function fitBox(requested, size) {
    const width = Math.max(Math.min(320, size.width), Math.min(size.width, requested.width ?? 466));
    const height = Math.max(Math.min(320, size.height), Math.min(size.height, requested.height ?? 760));
    const left = Math.max(GAP, Math.min(size.width + GAP - width, requested.left ?? size.width - width - 8));
    const top = Math.max(GAP, Math.min(size.height + GAP - height, requested.top ?? 24));
    return {left, top, width, height};
  }

  function fitBall(requested, size) {
    const left = Math.max(GAP, Math.min(size.width + GAP - BALL_SIZE, requested.ballLeft ?? size.width - BALL_SIZE - 8));
    const top = Math.max(GAP, Math.min(size.height + GAP - BALL_SIZE, requested.ballTop ?? size.height - BALL_SIZE - 8));
    return {left, top};
  }

  function restoreLayout(source) {
    const previous = source && typeof source === "object" ? source : {};
    const layout = {collapsed: previous.collapsed === true};
    for (const key of ["left", "top", "width", "height", "ballLeft", "ballTop"]) {
      if (Number.isFinite(previous[key])) layout[key] = previous[key];
    }
    if (Number.isFinite(previous.expandedWidth)) layout.width = previous.expandedWidth;
    if (Number.isFinite(previous.expandedHeight)) layout.height = previous.expandedHeight;
    return layout;
  }

  function place(current) {
    const size = sizeInViewport();
    const box = fitBox(current.layout, size);
    const ball = fitBall(current.layout, size);
    for (const [key, value] of Object.entries(box)) current.refs.panel.style[key] = `${value}px`;
    current.refs.ball.style.left = `${ball.left}px`;
    current.refs.ball.style.top = `${ball.top}px`;
  }

  function persistLayout(current) {
    save({panelLayout: current.layout});
  }

  function collapse(current, collapsed, persist = false) {
    if (!collapsed || persist) current.awaitingFlash = null;
    current.collapsed = collapsed;
    current.refs.panel.hidden = collapsed;
    current.refs.ball.hidden = !collapsed;
    current.refs.status.classList.toggle("sr-only", collapsed);
    if (collapsed) {
      current.shadow.append(current.refs.status);
      showShortcuts(current, false);
    } else {
      current.refs.statusSlot.append(current.refs.status);
    }
    if (persist) {
      current.layout.collapsed = collapsed;
      persistLayout(current);
    }
    place(current);
    if (!collapsed && current.activeTab === 0) keepTreeSelectionVisible(current);
  }

  function expandWithQueryFocus(current) {
    const focused = document.activeElement;
    const restoreFocus = current.collapsed && current.activeTab === 0 && document.hasFocus()
      && (focused === document.body || focused === document.documentElement) && !focused?.isContentEditable;
    collapse(current, false);
    if (restoreFocus) current.refs.input.focus({preventScroll: true});
  }

  function enableDrag(handle, start, move, finish, accept = () => true) {
    let pointer;
    handle.addEventListener("pointerdown", (event) => {
      if (pointer || event.button !== 0 || !accept(event)) return;
      pointer = {id: event.pointerId, x: event.clientX, y: event.clientY, start: start(), moved: false};
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (pointer?.id !== event.pointerId) return;
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      pointer.moved ||= Math.abs(dx) + Math.abs(dy) >= 4;
      if (pointer.moved) move(pointer.start, dx, dy);
    });
    function end(event) {
      if (pointer?.id !== event.pointerId) return;
      const moved = pointer.moved;
      pointer = undefined;
      finish(moved);
    }
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("lostpointercapture", end);
  }

  function installLayoutControls(current) {
    const {header, resize, ball} = current.refs;
    const box = () => fitBox(current.layout, sizeInViewport());
    const finish = (moved) => { if (moved) persistLayout(current); };
    enableDrag(header, box, (start, dx, dy) => {
      Object.assign(current.layout, fitBox({
        ...start, left: start.left + dx, top: start.top + dy,
      }, sizeInViewport()));
      place(current);
    }, finish, (event) => !event.target.closest("button"));
    enableDrag(resize, box, (start, dx, dy) => {
      const size = sizeInViewport();
      const width = Math.min(size.width + GAP - start.left, start.width + dx);
      const height = Math.min(size.height + GAP - start.top, start.height + dy);
      Object.assign(current.layout, fitBox({...start, width, height}, size));
      place(current);
    }, finish);
    enableDrag(ball, () => {
      current.ballDragged = false;
      return fitBall(current.layout, sizeInViewport());
    }, (start, dx, dy) => {
      const position = fitBall({ballLeft: start.left + dx, ballTop: start.top + dy}, sizeInViewport());
      Object.assign(current.layout, {ballLeft: position.left, ballTop: position.top});
      place(current);
    }, (moved) => {
      current.ballDragged = moved;
      finish(moved);
    });
    window.addEventListener("resize", () => place(current), {signal: current.events.signal});
  }

  function showShortcuts(current, open) {
    current.refs.shortcuts.hidden = !open;
    current.refs.shortcutsButton.setAttribute("aria-expanded", String(open));
  }

  function setMatches(current, matches) {
    current.matches = matches;
    current.active = matches.length ? 0 : -1;
    current.analysis = matches[0]?.snapshot;
    renderResults(current);
    renderAnalysis(current);
  }

  function renderResults(current) {
    const {count, list, previous, next, position, empty, ballCount} = current.refs;
    const total = current.matches.length;
    count.textContent = `${total} 条`;
    ballCount.textContent = String(total);
    ballCount.hidden = total === 0;
    list.hidden = total === 0;
    empty.hidden = total !== 0;
    previous.disabled = total < 2;
    next.disabled = total < 2;
    const fragment = document.createDocumentFragment();
    current.matches.forEach((match, index) => {
      const row = button("", () => selectResult(current, index),
        `${index + 1}. ${match.label ?? "节点"} ${match.preview ?? ""}`.trim(), "result");
      row.append(
        element("span", {className: "index"}, String(index + 1).padStart(2, "0")),
        element("code", {className: "node-label"}, match.label ?? "节点"),
        element("span", {className: "preview"}, match.preview ?? ""),
        element("span", {className: "frame"}, match.frameId === 0 ? "主页面" : "iframe"),
      );
      fragment.append(row);
    });
    list.replaceChildren(fragment);
    position.textContent = `${current.active + 1}/${total}`;
    list.children[current.active]?.setAttribute("aria-current", "true");
  }

  function renderAnalysis(current, resetTree = true) {
    const {analysisBody, analysisEmpty, tree, source, nodeXPath, copyAnalysis, ai, recheck, candidates} = current.refs;
    const match = current.matches[current.active];
    const snapshot = match?.snapshot;
    const active = current.analysis;
    analysisBody.hidden = !active;
    analysisEmpty.hidden = Boolean(active);
    copyAnalysis.disabled = !active;
    ai.disabled = !active;
    recheck.disabled = !active;
    source.textContent = active?.html || "";
    nodeXPath.textContent = active?.xpath || "";
    if (!snapshot) {
      tree.replaceChildren();
      candidates.replaceChildren();
      candidates.hidden = true;
      return;
    }
    if (!resetTree) {
      for (const row of tree.querySelectorAll("button")) {
        row.setAttribute("aria-pressed", String(row === current.activeTreeRow));
      }
      return;
    }
    function treeNode(node, className) {
      const row = button(node.label || node.xpath || "节点", () => {
        current.analysis = node;
        current.activeTreeRow = row;
        renderAnalysis(current, false);
      }, node.label || node.xpath || "节点", className);
      row.setAttribute("aria-pressed", String(node === active));
      return row;
    }
    function group(label, nodes, className) {
      const details = element("details", {open: true}, element("summary", {}, label));
      details.append(...nodes.map((node) => treeNode(node, className)));
      return details;
    }
    tree.replaceChildren();
    if (snapshot.ancestors?.length) tree.append(group("祖先节点", snapshot.ancestors, "ancestor-node"));
    current.activeTreeRow = treeNode(snapshot, "matched-node");
    tree.append(current.activeTreeRow);
    if (snapshot.children?.length) tree.append(group("子节点", snapshot.children, "child-node"));
    keepTreeSelectionVisible(current);
    candidates.hidden = !(current.commonAncestor || current.suggestions.length);
    candidates.replaceChildren();
    if (current.commonAncestor) {
      candidates.append(element("div", {}, "共同祖先 ", element("code", {}, current.commonAncestor.xpath)));
    }
    if (current.suggestions.length) {
      candidates.append(element("div", {className: "candidate-heading"}, "候选表达式"));
      for (const expression of current.suggestions) {
        candidates.append(button(expression, () => {
          current.refs.input.value = expression;
          current.refs.input.focus();
        }, expression, "candidate"));
      }
    }
  }

  function keepTreeSelectionVisible(current) {
    const row = current.activeTreeRow;
    const tree = current.refs.tree;
    if (!row?.isConnected || row.hidden || current.collapsed) return;
    const listRect = tree.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.bottom > listRect.bottom) tree.scrollTop += rowRect.bottom - listRect.bottom + 4;
    if (rowRect.top < listRect.top) tree.scrollTop -= listRect.top - rowRect.top + 4;
  }

  async function selectResult(current, index, scrollRow = true) {
    const match = current.matches[index];
    if (!match) return;
    const ticket = ++current.focusTicket;
    const rows = current.refs.list.children;
    rows[current.active]?.removeAttribute("aria-current");
    current.active = index;
    current.analysis = match.snapshot;
    const row = rows[index];
    row?.setAttribute("aria-current", "true");
    current.refs.position.textContent = `${index + 1}/${current.matches.length}`;
    renderAnalysis(current);
    if (scrollRow && row && !current.collapsed) {
      const list = current.refs.list;
      const listRect = list.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top;
      else if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom;
    }
    const response = await send("focus", {frameId: match.frameId, index: match.index});
    if (view === current && ticket === current.focusTicket && response && !response.ok) {
      setStatus(current, response.error || "当前节点已不可定位，可重新执行查询。", "warning");
    }
  }

  function navigate(current, step) {
    const length = current.matches.length;
    if (length) void selectResult(current, (current.active + step + length) % length);
  }

  function resetMatches(current) {
    current.focusTicket++;
    current.commonAncestor = undefined;
    current.suggestions = [];
    current.samplePaths = [];
    current.sampleWarning = "";
    setMatches(current, []);
    renderPicker(current);
  }

  async function runXPath(current, expression = current.refs.input.value) {
    const xpath = expression.trim();
    if (!xpath) {
      setStatus(current, "请输入 XPath 表达式。", "warning");
      current.refs.input.focus();
      return;
    }
    const operation = ++current.operation;
    const queryId = ++nextQueryId;
    current.awaitingFlash = {queryId, operation};
    current.mode = undefined;
    current.refs.input.value = xpath;
    current.executedXPath = xpath;
    resetMatches(current);
    setStatus(current, "正在查询…");
    collapse(current, true);
    save({xpathQuery: xpath});
    const response = await send("query", {xpath, queryId});
    if (view !== current || operation !== current.operation) return;
    const matches = response?.matches ?? [];
    const failureCount = response?.failures?.length ?? 0;
    setMatches(current, matches);
    if (!response?.ok) {
      setStatus(current, response?.error || "无法执行 XPath。", "error");
      expandWithQueryFocus(current);
      return;
    }
    const summary = failureCount
      ? `匹配 ${matches.length} 条，${failureCount} 个框架查询失败。`
      : `匹配 ${matches.length} 条。`;
    setStatus(current, summary, failureCount ? "warning" : "info");
    if (matches.length) void selectResult(current, 0, false);
    else expandWithQueryFocus(current);
  }

  async function clear(current) {
    const operation = ++current.operation;
    current.mode = undefined;
    resetMatches(current);
    const response = await send("clear");
    if (view !== current || operation !== current.operation) return;
    setStatus(current, response?.ok ? "已清除高亮。" : (response?.error || "未能清除高亮。"),
      response?.ok ? "info" : "error");
  }

  function renderPicker(current) {
    const {picker, pickerMode, pickedCount, samplePaths, sampleList, queryControls} = current.refs;
    const similar = current.mode === "similar";
    const warning = similar && current.sampleWarning;
    picker.hidden = !current.mode;
    picker.dataset.mode = current.mode || "";
    pickerMode.textContent = MODES[current.mode] || "";
    pickedCount.dataset.level = warning ? "warning" : "";
    pickedCount.textContent = similar
      ? warning || (current.samplePaths.length ? "请选择第二个样本" : "请选择第一个样本")
      : `已选 ${current.matches.length} 个`;
    const destination = similar ? picker : queryControls;
    if (samplePaths.parentNode !== destination) destination.append(samplePaths);
    samplePaths.hidden = current.samplePaths.length === 0;
    sampleList.replaceChildren(...current.samplePaths.map((xpath) => element("li", {}, element("code", {}, xpath))));
  }

  async function startPicker(current, mode) {
    const operation = ++current.operation;
    current.mode = mode;
    resetMatches(current);
    collapse(current, true);
    const response = await send("picker-start", {mode});
    if (view !== current || operation !== current.operation || current.mode !== mode) return;
    if (!response?.ok) {
      current.mode = undefined;
      renderPicker(current);
      expandWithQueryFocus(current);
      setStatus(current, response?.error || "无法开始拾取。", "error");
    } else if (response.failures?.length) {
      setStatus(current, `${response.failures.length} 个框架无法拾取。`, "warning");
    }
  }

  function endPicker(current, {keepSamples = false, warning} = {}) {
    if (!current.mode) return;
    ++current.operation;
    current.mode = undefined;
    if (!keepSamples) current.samplePaths = [];
    current.sampleWarning = "";
    renderPicker(current);
    expandWithQueryFocus(current);
    const summary = keepSamples ? `匹配 ${current.matches.length} 条。`
      : current.matches.length ? `已选择 ${current.matches.length} 个节点。` : "已结束拾取。";
    setStatus(current, warning || summary, warning ? "warning" : "info");
  }

  function stopPicker(current) {
    if (!current.mode) return;
    endPicker(current);
    void send("picker-stop");
  }

  function receivePicked(current, result) {
    if (result.mode !== current.mode) return;
    const similar = result.mode === "similar";
    if (similar) {
      if (Array.isArray(result.samplePaths)) current.samplePaths = result.samplePaths;
      current.sampleWarning = result.warning || "";
      if (!result.done) {
        renderPicker(current);
        return;
      }
    }
    current.executedXPath = result.xpath;
    current.refs.input.value = result.xpath;
    if (result.xpath) save({xpathQuery: result.xpath});
    current.commonAncestor = result.commonAncestor;
    current.suggestions = result.candidates || [];
    setMatches(current, result.matches || []);
    if (result.done) {
      endPicker(current, {keepSamples: similar});
      if (current.matches.length) void selectResult(current, 0, false);
      if (result.mode === "single" && current.matches[0]?.frameId === 0) {
        void copy(current, result.xpath, "XPath");
      }
    } else renderPicker(current);
  }

  async function copy(current, value, label, options = {}) {
    const {count = false, report = (text, level) => setStatus(current, text, level)} = options;
    if (!value) {
      report(`没有可复制的${label}。`, "warning");
      return;
    }
    let copied = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        copied = true;
      } catch {
        // The legacy clipboard command can still work on pages without Clipboard API access.
      }
    }
    if (!copied && view === current) {
      const previous = current.shadow.activeElement || document.activeElement;
      const scratch = element("textarea", {value, className: "clipboard-scratch"});
      current.shadow.append(scratch);
      try {
        scratch.focus({preventScroll: true});
        scratch.select();
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      } finally {
        scratch.remove();
        previous?.focus?.({preventScroll: true});
      }
    }
    if (view !== current) return;
    const suffix = count ? `（${[...value].length} 字符）` : "";
    report(copied ? `已复制${label}${suffix}。` : `无法复制${label}，请检查网页剪贴板权限。`,
      copied ? "info" : "warning");
  }

  function analysisText(current) {
    const original = current.matches[current.active]?.snapshot;
    const node = current.analysis;
    if (!original || !node) return "";
    const ancestry = original.ancestors || [];
    const siblings = original.children || [];
    const ancestorIndex = ancestry.indexOf(node);
    const childIndex = siblings.indexOf(node);
    let parents = ancestry;
    let parent = original.parentHTML;
    let previous = original.previousHTML;
    let next = original.nextHTML;
    if (ancestorIndex !== -1) {
      parents = ancestry.slice(0, ancestorIndex);
      parent = parents.at(-1)?.html;
      previous = undefined;
      next = undefined;
    } else if (childIndex !== -1) {
      parents = [...ancestry, original];
      parent = original.html;
      previous = siblings[childIndex - 1]?.html;
      next = siblings[childIndex + 1]?.html;
    }
    const xpath = node.xpath;
    const parts = [
      `页面标题：${original.title || document.title}`,
      `页面地址：${original.url || location.href}`,
      `当前 XPath：\n${current.executedXPath || current.refs.input.value}`,
      xpath && `分析节点 XPath：\n${xpath}`,
      parents.length && `祖先结构：${parents.map((item) => item.label || item.xpath).join(" > ")}`,
      node.html && `当前节点源码：\n${node.html}`,
      parent && `父节点源码：\n${parent}`,
      previous && `前一兄弟节点源码：\n${previous}`,
      next && `后一兄弟节点源码：\n${next}`,
    ];
    return parts.filter(Boolean).join("\n\n");
  }

  function copyAnalysis(current, prompt) {
    const analysis = analysisText(current);
    if (!analysis) return;
    const text = prompt
      ? `请根据以下网页结构分析当前 XPath，提供稳定且可验证的 XPath 1.0 表达式，并说明每个建议匹配的节点。\n\n${analysis}`
      : analysis;
    void copy(current, text, prompt ? " AI 提示词" : "分析", {count: prompt});
  }

  function selectTab(current, selected) {
    if (current.activeTab === selected) return;
    const {tabs, body, ai, recheck, referenceStatus} = current.refs;
    const previous = tabs[current.activeTab];
    if (previous) previous.scrollTop = body.scrollTop;
    current.activeTab = selected;
    tabs.forEach(({control, panel}, index) => {
      const active = index === selected;
      control.setAttribute("aria-selected", String(active));
      control.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
    });
    const isQuery = selected === 0;
    ai.hidden = recheck.hidden = !isQuery;
    referenceStatus.hidden = isQuery;
    referenceStatus.textContent = "";
    body.scrollTop = tabs[selected].scrollTop;
  }

  function buildTabs(current, entries) {
    const nav = region("nav", "面板导航", "tabs");
    nav.setAttribute("role", "tablist");
    current.refs.tabs = entries.map(([label, panel], index) => {
      const control = button(label, () => selectTab(current, index));
      control.id = `${panel.id}-tab`;
      control.setAttribute("role", "tab");
      control.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", control.id);
      panel.tabIndex = 0;
      nav.append(control);
      return {control, panel, scrollTop: 0};
    });
    nav.addEventListener("keydown", (event) => {
      const tabs = current.refs.tabs;
      const index = tabs.findIndex(({control}) => control === event.target);
      if (index === -1) return;
      let next;
      switch (event.key) {
        case "ArrowRight": next = (index + 1) % tabs.length; break;
        case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      selectTab(current, next);
      tabs[next].control.focus();
    });
    return nav;
  }

  function copyReference(current, value, label) {
    const tab = current.activeTab;
    function report(text, level) {
      if (current.activeTab !== tab) return;
      current.refs.referenceStatus.textContent = text;
      current.refs.referenceStatus.dataset.level = level;
    }
    void copy(current, value, label, {report});
  }

  function build(current, query, createReferenceSections) {
    const refs = current.refs;
    const heading = element("h2", {}, "XPath 助手");
    const brand = element("span", {className: "brand"}, "⌖");
    brand.setAttribute("aria-hidden", "true");
    refs.shortcutsButton = button("快捷键", () => showShortcuts(current, refs.shortcuts.hidden),
      "查看所有快捷键", "toolbar-button shortcut-toggle");
    refs.shortcutsButton.setAttribute("aria-expanded", "false");
    refs.shortcutsButton.setAttribute("aria-controls", "shortcuts");
    refs.header = element("header", {className: "header"}, brand, heading, refs.shortcutsButton,
      button("−", () => collapse(current, true, true), "收起面板", "toolbar-button icon"),
      button("×", () => closePanel(), "关闭面板", "toolbar-button icon"));

    refs.shortcuts = region("section", "所有快捷键", "popover shortcuts",
      element("div", {className: "popover-heading"}, element("h3", {}, "所有快捷键"),
        button("×", () => showShortcuts(current, false), "关闭快捷键列表", "toolbar-button icon")),
      element("dl", {},
        element("dt", {}, "执行并高亮"),
        element("dd", {}, element("kbd", {}, "Ctrl"), " / ", element("kbd", {}, "⌘"),
          " + ", element("kbd", {}, "Enter"), " 查询面板内"),
        element("dt", {}, "拾取样本"),
        element("dd", {}, element("kbd", {}, "Ctrl"), " + 点击"),
        element("dt", {}, "结束或取消拾取"),
        element("dd", {}, element("kbd", {}, "Esc"), " 拾取模式开启时")));
    refs.shortcuts.id = "shortcuts";
    refs.shortcuts.hidden = true;
    refs.input = element("textarea", {id: "xpath-entry", value: query, spellcheck: false, rows: 2});
    refs.input.addEventListener("input", () => setStatus(current, ""));
    refs.run = button("执行并高亮", () => runXPath(current), "执行并高亮", "primary");
    refs.run.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
    refs.run.append(element("kbd", {}, "Ctrl / ⌘ + Enter"));
    refs.queryControls = region("section", "查询 XPath", "section query",
      element("label", {htmlFor: refs.input.id}, "XPath 表达式"),
      element("div", {className: "input-box"}, refs.input,
        button("复制", () => copy(current, refs.input.value, " XPath"), "复制 XPath", "input-copy")),
      element("div", {className: "query-actions"}, refs.run, button("清除高亮", () => clear(current))),
      element("div", {className: "picker-actions"},
        ...Object.entries(MODES).map(([mode, label]) => button(label, () => startPicker(current, mode)))));

    refs.status = element("div", {className: "status"});
    refs.status.setAttribute("role", "status");
    refs.statusSlot = element("div", {}, refs.status);
    refs.count = element("span", {className: "count"}, "0 条");
    refs.position = element("span", {id: "match-position", className: "position"}, "0/0");
    refs.previous = button("‹", () => navigate(current, -1), "上一项", "toolbar-button icon");
    refs.next = button("›", () => navigate(current, 1), "下一项", "toolbar-button icon");
    refs.list = region("div", "匹配列表", "match-list");
    refs.empty = element("p", {className: "empty"}, "暂无匹配结果。");
    const results = region("section", "匹配结果", "section results",
      element("div", {className: "section-heading"}, element("h3", {}, "匹配结果"), refs.count,
        element("div", {className: "result-nav"}, refs.previous, refs.position, refs.next)), refs.list, refs.empty);

    refs.tree = region("div", "DOM 层级", "tree");
    refs.source = region("pre", "当前节点源码", "source");
    refs.nodeXPath = region("code", "当前节点 XPath", "node-xpath");
    refs.copyAnalysis = button("复制分析", () => copyAnalysis(current, false), "复制分析", "toolbar-button");
    refs.analysisEmpty = element("p", {className: "empty"}, "选择匹配项后可查看节点结构和源码。");
    refs.candidates = element("div", {className: "candidates"});
    refs.analysisBody = element("div", {},
      element("div", {className: "analysis-grid"}, refs.tree, refs.source), refs.nodeXPath, refs.candidates);
    const analysis = region("section", "DOM 分析", "section analysis",
      element("div", {className: "section-heading"}, element("h3", {}, "DOM 分析"), refs.copyAnalysis),
      refs.analysisBody, refs.analysisEmpty);

    refs.recheck = button("重新校验", () => {
      const match = current.matches[current.active];
      const expression = current.analysis?.xpath;
      if (match && match.frameId !== 0 && !expression?.includes("\n")) {
        setStatus(current, "无法唯一定位当前 iframe。可用「执行并高亮」重新查询。", "warning");
        return;
      }
      void runXPath(current, expression || current.refs.input.value);
    }, "重新校验", "toolbar-button");
    refs.ai = button("AI 提示词", () => copyAnalysis(current, true), "复制 AI 提示词", "toolbar-button accent");
    refs.resize = element("span", {className: "resize", title: "拖动以调整面板大小"});
    refs.resize.setAttribute("aria-hidden", "true");
    const footer = element("footer", {className: "footer"}, refs.recheck, refs.ai, refs.resize);
    const queryPanel = element("div", {id: "query-section"}, refs.queryControls, refs.statusSlot, results, analysis);
    const {examples, help, about} = createReferenceSections({copy: (value, label) => copyReference(current, value, label)});
    const tabs = buildTabs(current, [["查询", queryPanel], ["XPath 参考", examples], ["使用方法", help], ["关于作者", about]]);
    refs.referenceStatus = element("div", {className: "status"});
    refs.referenceStatus.setAttribute("role", "status");
    refs.body = element("div", {className: "body"}, refs.referenceStatus, queryPanel, examples, help, about);
    refs.panel = region("aside", "XPath 助手悬浮面板", "panel", refs.header, refs.shortcuts, tabs, refs.body, footer);
    selectTab(current, 0);

    refs.ballCount = element("span", {className: "ball-count"});
    refs.ballCount.setAttribute("aria-hidden", "true");
    refs.ball = button("⌖", () => {
      if (current.ballDragged) {
        current.ballDragged = false;
        return;
      }
      collapse(current, false, true);
      const entry = current.activeTab === 0 ? refs.input : refs.tabs[current.activeTab].control;
      entry.focus({preventScroll: true});
    }, "展开面板", "ball");
    refs.ball.append(refs.ballCount);
    refs.pickerMode = element("strong");
    refs.pickedCount = element("span");
    refs.pickedCount.setAttribute("role", "status");
    const pickerHint = element("span", {id: "picker-hint"}, "按住 Ctrl 并点击");
    refs.sampleList = element("ol", {className: "sample-list"});
    refs.samplePaths = region("section", "样本 XPath", "sample-paths",
      element("h4", {}, "样本 XPath"), refs.sampleList);
    const stop = button("结束拾取", () => stopPicker(current));
    stop.append(element("kbd", {}, "Esc"));
    refs.picker = region("aside", "拾取状态", "picker",
      element("div", {className: "picker-controls"},
        element("span", {className: "brand"}, "⌖"),
        element("div", {className: "picker-text"}, refs.pickerMode, pickerHint, refs.pickedCount), stop));
    refs.picker.setAttribute("aria-describedby", pickerHint.id);
    current.shadow.append(refs.panel, refs.ball, refs.picker);
    current.shadow.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || refs.shortcuts.hidden) return;
      event.stopPropagation();
      showShortcuts(current, false);
    });
    installLayoutControls(current);
    resetMatches(current);
    collapse(current, current.layout.collapsed);
  }

  async function openPanel() {
    const [sheets, stored, {createReferenceSections}] = await Promise.all([
      loadStyles(),
      chrome.storage.local.get(["xpathQuery", "panelLayout"]).catch(() => ({})),
      import(chrome.runtime.getURL("reference.js")),
    ]);
    if (!document.documentElement && document.readyState === "loading") {
      await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, {once: true}));
    }
    const host = element("div", {id: "xpath-assistant-root"});
    host[Symbol.for("xpath-assistant-panel-host")] = true;
    const shadow = host.attachShadow({mode: "open"});
    shadow.adoptedStyleSheets = sheets;
    const current = {
      host,
      shadow,
      refs: {},
      layout: restoreLayout(stored.panelLayout),
      events: new AbortController(),
      matches: [],
      active: -1,
      operation: 0,
      focusTicket: 0,
      executedXPath: "",
    };
    const query = typeof stored.xpathQuery === "string" ? stored.xpathQuery : DEFAULT_QUERY;
    build(current, query, createReferenceSections);
    view = current;
    document.documentElement.append(host);
    if (!current.collapsed) current.refs.input.focus({preventScroll: true});
  }

  function closePanel() {
    const current = view;
    if (!current) return;
    view = undefined;
    current.events.abort();
    current.host.remove();
    if (current.mode) void send("picker-stop");
    void send("clear");
  }

  window.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.isComposing || event.repeat) return;
    const current = view;
    if (!current || current.collapsed || current.mode || current.activeTab !== 0) return;
    if (!event.composedPath().includes(current.refs.panel)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void runXPath(current);
  }, {capture: true});

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "xpath:toggle") {
      toolbarQueue = toolbarQueue.catch(() => {}).then(() => view ? closePanel() : openPanel());
      toolbarQueue.then(() => sendResponse({ok: true}),
        (error) => sendResponse({ok: false, error: error.message}));
      return true;
    }
    if (message.type === "xpath:flash-ended") {
      const current = view;
      const pending = current?.awaitingFlash;
      if (pending && pending.queryId === message.queryId && pending.operation === current.operation) {
        setTimeout(() => {
          if (view === current && current.awaitingFlash === pending && current.operation === pending.operation) {
            expandWithQueryFocus(current);
          }
        }, AUTO_EXPAND_DELAY_MS);
      }
      sendResponse({ok: true});
      return false;
    }
    if (view && message.type === "xpath:picked") receivePicked(view, message);
    if (view && message.type === "xpath:picker-ended") endPicker(view, {warning: message.warning});
    return false;
  });
})();
