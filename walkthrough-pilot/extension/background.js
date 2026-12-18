// The service worker coordinates the side panel and a guide running in each tab.
const API_URL = "http://localhost:8000/next-step";
const stateKey = (tabId) => `task-${tabId}`;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

async function getTask(tabId) {
  return (await chrome.storage.session.get(stateKey(tabId)))[stateKey(tabId)];
}

async function saveTask(tabId, task) {
  await chrome.storage.session.set({ [stateKey(tabId)]: task });
}

async function removeTask(tabId) {
  await chrome.storage.session.remove(stateKey(tabId));
}

function notifyPanel(tabId, payload) {
  chrome.runtime.sendMessage({ type: "PANEL_STATUS", tabId, ...payload }).catch(() => {});
}

async function tellPage(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // The declared content script may not be available yet (for example, a chrome:// page).
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function startTask(message) {
  const tab = await activeTab();
  if (!tab?.id || !/^https?:|^file:/.test(tab.url || "")) {
    return { ok: false, error: "Open a normal website tab first." };
  }
  const task = {
    active: true,
    goal: message.goal.trim(),
    language: message.language || "en",
    history: [],
    stepCount: 0,
    voice: Boolean(message.voice),
    largeText: Boolean(message.largeText)
  };
  await saveTask(tab.id, task);
  // Usually this is already present because it is declared in the manifest.
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }).catch(() => {});
  await tellPage(tab.id, { type: "BEGIN_GUIDE", task });
  notifyPanel(tab.id, { kind: "started", stepNumber: 1, history: [] });
  return { ok: true, tabId: tab.id };
}

async function requestNext(tabId, pageMessage) {
  const task = await getTask(tabId);
  if (!task?.active) return { error: "The guide is not active." };

  if (pageMessage.completedInstruction) {
    task.history.push(`[id:${pageMessage.completedId}] ${pageMessage.completedInstruction}`);
    task.stepCount += 1;
    await saveTask(tabId, task);
    notifyPanel(tabId, { kind: "history", history: task.history, stepNumber: task.stepCount + 1 });
    if (task.stepCount >= 25) {
      task.active = false;
      await saveTask(tabId, task);
      const result = { element_id: null, instruction: "Step limit reached.", done: true };
      notifyPanel(tabId, { kind: "done", instruction: result.instruction, stepNumber: task.stepCount, history: task.history });
      return result;
    }
  }

  const body = {
    goal: task.goal,
    url: pageMessage.url,
    language: task.language,
    elements: pageMessage.elements,
    history: task.history,
    stuck: Boolean(pageMessage.stuck),
    avoid_id: pageMessage.avoidId ?? null
  };
  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error(`Backend returned ${response.status}`);
    const result = await response.json();
    if (result.done) {
      task.active = false;
      await saveTask(tabId, task);
      notifyPanel(tabId, { kind: "done", instruction: result.instruction, stepNumber: task.stepCount + 1, history: task.history });
    } else {
      notifyPanel(tabId, { kind: "instruction", instruction: result.instruction, stepNumber: task.stepCount + 1, history: task.history });
    }
    return result;
  } catch (error) {
    const text = "I can’t reach the guide service. Start the backend and try again.";
    notifyPanel(tabId, { kind: "error", error: text });
    return { error: text };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message.type === "START_TASK") return sendResponse(await startTask(message));
    if (message.type === "REQUEST_NEXT_STEP") return sendResponse(await requestNext(sender.tab?.id, message));
    if (message.type === "STOP_TASK") {
      const tab = await activeTab();
      if (tab?.id) {
        await removeTask(tab.id);
        await tellPage(tab.id, { type: "STOP_GUIDE" });
        notifyPanel(tab.id, { kind: "stopped", instruction: "Guide stopped.", history: [] });
      }
      return sendResponse({ ok: true });
    }
    if (message.type === "STUCK") {
      const tab = await activeTab();
      if (tab?.id) await tellPage(tab.id, { type: "STUCK_GUIDE" });
      return sendResponse({ ok: true });
    }
    if (message.type === "GET_TASK") {
      const tab = await activeTab();
      return sendResponse({ task: tab?.id ? await getTask(tab.id) : null, tabId: tab?.id });
    }
  })().catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== "complete") return;
  setTimeout(async () => {
    const task = await getTask(tabId);
    if (task?.active) await tellPage(tabId, { type: "BEGIN_GUIDE", task });
  }, 350);
});

chrome.tabs.onRemoved.addListener((tabId) => removeTask(tabId));
