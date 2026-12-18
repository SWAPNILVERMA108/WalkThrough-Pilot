const $ = (id) => document.getElementById(id);
const goal = $("goal"), language = $("language"), voice = $("voice"), largeText = $("largeText");
const instruction = $("instruction"), step = $("step"), historyList = $("history"), speechMessage = $("speech-message");

function cleanHistory(item) { return item.replace(/^\[id:\d+\]\s*/, ""); }
function renderHistory(history = []) {
  historyList.innerHTML = "";
  if (!history.length) { historyList.innerHTML = "<li>No completed steps yet.</li>"; return; }
  history.forEach((item) => { const li = document.createElement("li"); li.textContent = cleanHistory(item); historyList.append(li); });
}
function show(message, kind = "") { instruction.textContent = message; instruction.className = kind; }

async function loadSettings() {
  const saved = await chrome.storage.local.get({ voice: false, largeText: false, language: "en" });
  voice.checked = saved.voice; largeText.checked = saved.largeText; language.value = saved.language;
  document.body.classList.toggle("large", saved.largeText);
  const response = await chrome.runtime.sendMessage({ type: "GET_TASK" });
  if (response?.task) {
    goal.value = response.task.goal; language.value = response.task.language;
    renderHistory(response.task.history); step.textContent = `Step ${response.task.stepCount + 1}`;
  }
}

[voice, largeText, language].forEach((control) => control.addEventListener("change", async () => {
  await chrome.storage.local.set({ voice: voice.checked, largeText: largeText.checked, language: language.value });
  document.body.classList.toggle("large", largeText.checked);
}));

$("start").addEventListener("click", async () => {
  if (!goal.value.trim()) return show("Please describe what you want to do.", "error");
  show("Finding the next step…"); step.textContent = "Starting…"; renderHistory([]);
  const response = await chrome.runtime.sendMessage({ type: "START_TASK", goal: goal.value, language: language.value, voice: voice.checked, largeText: largeText.checked });
  if (!response?.ok) show(response?.error || "Could not start the guide.", "error");
});
$("stuck").addEventListener("click", () => chrome.runtime.sendMessage({ type: "STUCK" }));
$("stop").addEventListener("click", async () => { await chrome.runtime.sendMessage({ type: "STOP_TASK" }); });

$("mic").addEventListener("click", () => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) { speechMessage.textContent = "Speech input is not available here. You can still type your goal."; return; }
  const recognition = new Recognition(); recognition.lang = language.value === "hi" ? "hi-IN" : "en-IN";
  recognition.onresult = (event) => { goal.value = event.results[0][0].transcript; speechMessage.textContent = "I heard your goal. You can edit it before starting."; };
  recognition.onerror = () => { speechMessage.textContent = "Microphone permission was not available. You can still type your goal."; };
  recognition.start();
});

chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== "PANEL_STATUS") return;
  if (message.history) renderHistory(message.history);
  if (message.stepNumber) step.textContent = `Step ${message.stepNumber}`;
  if (message.kind === "instruction" || message.kind === "done" || message.kind === "stopped") show(message.instruction || "Task completed.", message.kind);
  if (message.kind === "error") show(message.error, "error");
  if (message.kind === "started") { step.textContent = "Step 1"; show("Looking at the page…"); }
});

loadSettings();
