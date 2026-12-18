# WalkThrough Pilot

WalkThrough Pilot is a Chrome extension and small FastAPI service that guides a person through a website one action at a time. It highlights the next control and explains what to do, but the person always does the clicking and typing.

## Run the backend

Open a terminal in the project and run:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Check that it is available by opening [http://localhost:8000/health](http://localhost:8000/health). It should return `{"status":"ok"}`.

## Load the extension

1. In Chrome, open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked**.
4. Select the `walkthrough-pilot/extension` folder.
5. Click the WalkThrough Pilot extension icon to open its side panel.

## Serve and test the demo

In a second terminal:

```powershell
cd demo-site
python -m http.server 5500
```

Visit [http://localhost:5500](http://localhost:5500), open the extension panel, and try:

- `pay my electricity bill` — sign in, choose **Pay Bill**, fill the consumer number and amount yourself, then choose **Pay Now**.
- `download my receipt` — sign in, choose **Download Receipt**, then choose **Download Receipt** again.

The demo does not process a payment or create a real download.

## Use an LLM, or use mock mode

Mock mode is enabled automatically when `LLM_API_KEY` is blank. It uses a simple local matching rule, so the demo works without internet access or an API account.

To use an OpenAI-compatible model, copy `backend/.env.example` to `backend/.env` and set `LLM_API_KEY`, `LLM_BASE_URL`, and `LLM_MODEL`. Restart the backend afterwards. The only provider-specific logic is contained in `call_llm()` in `backend/main.py`.

## How it works

The side panel sends the user’s goal to the extension. The page helper scans only visible interactive controls and sends their labels and safe metadata to the local backend. The backend returns one element id plus an instruction. The extension draws a non-interactive glow and tooltip around that element, then waits for the user’s own action before requesting the next step.

## Privacy and safety

- There is one mode: Guide mode. The extension never clicks, types, submits forms, or changes page controls.
- It never reads or sends input values, cookies, or page HTML.
- Password, OTP, PIN, CVV, card, Aadhaar, and UPI-like fields receive a “Type this yourself” reminder.
- **Stop** immediately removes highlights and ends the task.
- The extension requests only `activeTab`, `storage`, `sidePanel`, `scripting`, and `tabs` permissions, with local backend access at `http://localhost:8000/*`.
