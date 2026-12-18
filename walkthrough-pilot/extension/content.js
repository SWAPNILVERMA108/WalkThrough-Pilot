// Dormant page helper. It only draws guidance; it never operates page controls.
(() => {
  if (window.__walkThroughPilotLoaded) return;
  window.__walkThroughPilotLoaded = true;

  let active = false;
  let task = null;
  let elementMap = new Map();
  // The time-based starting point prevents ids from colliding after a full-page navigation.
  let nextId = Math.floor(performance.timeOrigin);
  const elementIds = new WeakMap();
  let currentId = null;
  let currentInstruction = "";
  let box, tip, updateFrame, mutationObserver, urlTimer;
  let progressListeners = [];
  let progressSent = false;
  let ignoreMutationsUntil = 0;

  const sensitivePattern = /password|otp|pin|cvv|card|aadhaar|upi/i;
  const overlayClass = "wtp-overlay";

  function visible(el) {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
  }

  function labelFor(el) {
    if (el.labels?.length) return [...el.labels].map((label) => label.innerText).join(" ");
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return label.innerText;
    }
    return "";
  }

  function elementText(el) {
    return (el.getAttribute("aria-label") || labelFor(el) || el.getAttribute("placeholder") ||
      el.getAttribute("title") || el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
  }

  function scanPage() {
    elementMap = new Map();
    const selector = "a, button, input, select, textarea, [role=button], [onclick]";
    const items = [];
    for (const el of document.querySelectorAll(selector)) {
      if (items.length >= 60) break;
      if (el.closest(`.${overlayClass}`) || !visible(el) || el.disabled) continue;
      const text = elementText(el);
      const type = el instanceof HTMLInputElement ? (el.type || "text") : "";
      const metadata = `${el.name || ""} ${el.id || ""} ${text} ${el.getAttribute("placeholder") || ""}`;
      const sensitive = type === "password" || sensitivePattern.test(metadata);
      let id = elementIds.get(el);
      if (!id) { id = nextId++; elementIds.set(el, id); }
      elementMap.set(id, el);
      items.push({ id, tag: el.tagName.toLowerCase(), text, type, sensitive });
    }
    return items;
  }

  function positionOverlay() {
    const el = elementMap.get(currentId);
    if (!el || !box || !tip) return;
    const rect = el.getBoundingClientRect();
    box.style.left = `${Math.max(0, rect.left - 4)}px`;
    box.style.top = `${Math.max(0, rect.top - 4)}px`;
    box.style.width = `${rect.width + 8}px`;
    box.style.height = `${rect.height + 8}px`;
    const below = rect.bottom + 14;
    tip.style.left = `${Math.max(12, Math.min(window.innerWidth - tip.offsetWidth - 12, rect.left))}px`;
    tip.style.top = `${below + tip.offsetHeight < window.innerHeight ? below : Math.max(10, rect.top - tip.offsetHeight - 14)}px`;
  }

  function schedulePosition() {
    cancelAnimationFrame(updateFrame);
    updateFrame = requestAnimationFrame(positionOverlay);
  }

  function removeHighlight() {
    box?.remove(); tip?.remove(); box = tip = null;
    cancelAnimationFrame(updateFrame);
    window.removeEventListener("scroll", schedulePosition, true);
    window.removeEventListener("resize", schedulePosition);
    speechSynthesis.cancel();
  }

  function showCompletion(text) {
    removeHighlight();
    tip = document.createElement("div");
    tip.className = `${overlayClass} wtp-tip${task?.largeText ? " wtp-large" : ""}`;
    tip.textContent = text || "Task completed.";
    tip.style.left = "16px";
    tip.style.top = "16px";
    document.documentElement.append(tip);
    say(tip.textContent);
    setTimeout(() => { if (tip) { tip.remove(); tip = null; } }, 5000);
  }

  function stopProgressWatch() {
    mutationObserver?.disconnect(); mutationObserver = null;
    clearInterval(urlTimer); urlTimer = null;
    for (const [event, handler] of progressListeners) document.removeEventListener(event, handler, true);
    progressListeners = [];
  }

  function say(text) {
    if (!task?.voice || !("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = task.language === "hi" ? "hi-IN" : "en-IN";
    speechSynthesis.speak(utterance);
  }

  function sensitiveText() {
    return task?.language === "hi" ? "इसे आप खुद भरें। मैं इसे नहीं देख सकता।" : "Type this yourself. I can’t see it.";
  }

  function highlightElement(el, instruction, isSensitive) {
    removeHighlight();
    currentInstruction = instruction;
    el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    box = document.createElement("div");
    box.className = `${overlayClass} wtp-box`;
    tip = document.createElement("div");
    tip.className = `${overlayClass} wtp-tip${task?.largeText ? " wtp-large" : ""}`;
    const shown = isSensitive ? sensitiveText() : instruction;
    tip.textContent = shown;
    document.documentElement.append(box, tip);
    window.addEventListener("scroll", schedulePosition, true);
    window.addEventListener("resize", schedulePosition);
    setTimeout(schedulePosition, 250);
    say(shown);
    watchForProgress(el);
  }

  function markProgress() {
    if (progressSent || !active) return;
    progressSent = true;
    stopProgressWatch();
    removeHighlight();
    setTimeout(() => requestStep({ completedInstruction: currentInstruction, completedId: currentId }), 900);
  }

  function watchForProgress(el) {
    stopProgressWatch(); progressSent = false;
    let userTyped = false;
    const clicked = (event) => { if (event.target === el || el.contains(event.target)) markProgress(); };
    const typed = (event) => {
      if (event.target !== el) return;
      if (event.type === "input") { userTyped = true; return; }
      if (event.type === "keydown" && event.key === "Enter") markProgress();
      if (event.type === "change" || (event.type === "blur" && userTyped)) markProgress();
    };
    document.addEventListener("click", clicked, true);
    progressListeners.push(["click", clicked]);
    if (el.matches("input, textarea, select")) {
      for (const event of ["input", "blur", "change", "keydown"]) { document.addEventListener(event, typed, true); progressListeners.push([event, typed]); }
    }
    let oldUrl = location.href;
    urlTimer = setInterval(() => { if (location.href !== oldUrl) markProgress(); }, 400);
    ignoreMutationsUntil = Date.now() + 1000;
    mutationObserver = new MutationObserver(() => {
      if (Date.now() < ignoreMutationsUntil) return;
      clearTimeout(mutationObserver._timer);
      mutationObserver._timer = setTimeout(markProgress, 800);
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true, attributes: true });
  }

  async function requestStep(extra = {}) {
    if (!active) return;
    const elements = scanPage();
    const response = await chrome.runtime.sendMessage({
      type: "REQUEST_NEXT_STEP", url: location.href, elements, ...extra
    }).catch(() => ({ error: "The extension service worker is unavailable." }));
    if (!active || response?.error) return;
    if (response.done) {
      showCompletion(response.instruction || "Task completed.");
      currentId = null;
      return;
    }
    currentId = response.element_id;
    const el = elementMap.get(currentId);
    if (el) highlightElement(el, response.instruction, elements.find((item) => item.id === currentId)?.sensitive || false);
    // A null id intentionally leaves the explanatory instruction in the side panel only.
  }

  function begin(newTask) {
    active = true; task = newTask;
    requestStep();
  }

  function stop() {
    active = false; currentId = null; currentInstruction = "";
    stopProgressWatch(); removeHighlight();
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "BEGIN_GUIDE") begin(message.task);
    if (message.type === "STOP_GUIDE") stop();
    if (message.type === "STUCK_GUIDE" && active) {
      stopProgressWatch(); removeHighlight();
      requestStep({ stuck: true, avoidId: currentId });
    }
  });
})();
