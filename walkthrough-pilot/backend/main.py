"""WalkThrough Pilot development backend."""
import json
import os
import re
from typing import Literal

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv()
app = FastAPI(title="WalkThrough Pilot API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False,
                   allow_methods=["*"], allow_headers=["*"])


class PageElement(BaseModel):
    id: int
    tag: str
    text: str = ""
    type: str = ""
    sensitive: bool = False


class NextStepRequest(BaseModel):
    goal: str = Field(min_length=1, max_length=500)
    url: str
    language: Literal["en", "hi"] = "en"
    elements: list[PageElement] = Field(max_length=60)
    history: list[str] = Field(default_factory=list, max_length=25)
    stuck: bool = False
    avoid_id: int | None = None


class NextStepResponse(BaseModel):
    element_id: int | None
    instruction: str
    done: bool = False


SYSTEM_PROMPT = """You are WalkThrough Pilot, a friendly guide for a non-technical user.
Choose exactly ONE next element from the supplied list for the user to interact with.
Never invent an element id. Give one short, simple, friendly instruction in the requested
language. If the goal is complete, return done=true. If it cannot be done from this page,
return element_id=null and a helpful instruction. Never ask for, reveal, or repeat
passwords, OTPs, PINs, CVVs, card numbers, or other secrets. The user performs every
click and every keystroke themselves. Reply ONLY with valid JSON in this exact shape:
{"element_id": number|null, "instruction": string, "done": boolean}."""


def strip_fences(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE)
    return text.strip()


def used_ids(history: list[str]) -> set[int]:
    return {int(match) for item in history for match in re.findall(r"\[id:(\d+)\]", item)}


def fallback(language: str, message: str | None = None) -> NextStepResponse:
    if message:
        return NextStepResponse(element_id=None, instruction=message, done=False)
    text = "I couldn’t find a safe next step on this page. Try another page or reword your goal."
    if language == "hi":
        text = "मुझे इस पेज पर अगला सुरक्षित कदम नहीं मिला। दूसरा पेज खोलें या अपना लक्ष्य बदलकर लिखें।"
    return NextStepResponse(element_id=None, instruction=text, done=False)


async def call_llm(request: NextStepRequest) -> dict:
    """The one provider-specific call. Any OpenAI-compatible service can be used."""
    base_url = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    key = os.getenv("LLM_API_KEY", "")
    payload = {
        "model": os.getenv("LLM_MODEL", "gpt-4o-mini"),
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": json.dumps(request.model_dump(), ensure_ascii=False)},
        ],
    }
    async with httpx.AsyncClient(timeout=25) as client:
        response = await client.post(f"{base_url}/chat/completions", json=payload,
                                     headers={"Authorization": f"Bearer {key}"})
        response.raise_for_status()
    return json.loads(strip_fences(response.json()["choices"][0]["message"]["content"]))


def mock_instruction(element: PageElement, language: str) -> str:
    label = element.text or element.tag
    if language == "hi":
        return f"'{label}' पर क्लिक करें।" if element.tag not in {"input", "textarea", "select"} else f"'{label}' भरें।"
    return f"Click '{label}'." if element.tag not in {"input", "textarea", "select"} else f"Fill in '{label}'."


def mock_next_step(request: NextStepRequest) -> NextStepResponse:
    completed = " ".join(request.history).lower()
    if "paybill" in request.url.lower() and "pay now" in completed:
        text = "Payment demo completed." if request.language == "en" else "भुगतान डेमो पूरा हुआ।"
        return NextStepResponse(element_id=None, instruction=text, done=True)
    if "receipt" in request.url.lower() and "download receipt" in completed:
        text = "Receipt download demo completed." if request.language == "en" else "रसीद डाउनलोड डेमो पूरा हुआ।"
        return NextStepResponse(element_id=None, instruction=text, done=True)
    available = [el for el in request.elements if el.id not in used_ids(request.history) and el.id != request.avoid_id]
    if not available:
        return fallback(request.language)
    goal_words = set(re.findall(r"[\w]+", (request.goal + " " + " ".join(request.history)).lower()))
    url = request.url.lower()

    # These small page-aware preferences make the included demo work without a network API.
    if "paybill" in url:
        fields = [el for el in available if el.tag in {"input", "select", "textarea"}]
        if fields:
            return NextStepResponse(element_id=fields[0].id, instruction=mock_instruction(fields[0], request.language))
    scores: list[tuple[int, PageElement]] = []
    for el in available:
        words = set(re.findall(r"[\w]+", el.text.lower()))
        score = len(goal_words & words) * 10
        if el.tag in {"button", "a"}: score += 1
        if request.stuck and el.id == request.avoid_id: score -= 100
        scores.append((score, el))
    _, best = max(scores, key=lambda pair: pair[0])
    return NextStepResponse(element_id=best.id, instruction=mock_instruction(best, request.language))


def validate_result(raw: dict, request: NextStepRequest) -> NextStepResponse:
    try:
        element_id = raw.get("element_id")
        if element_id is not None and (not isinstance(element_id, int) or element_id not in {el.id for el in request.elements}):
            raise ValueError("Unknown element id")
        instruction = raw.get("instruction")
        done = raw.get("done")
        if not isinstance(instruction, str) or not isinstance(done, bool):
            raise ValueError("Invalid response shape")
        return NextStepResponse(element_id=element_id, instruction=instruction[:400], done=done)
    except (AttributeError, ValueError):
        return fallback(request.language)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/next-step", response_model=NextStepResponse)
async def next_step(request: NextStepRequest):
    # No request details are logged: goals and element lists can be personal.
    if not os.getenv("LLM_API_KEY", "").strip():
        return mock_next_step(request)
    try:
        return validate_result(await call_llm(request), request)
    except (httpx.HTTPError, KeyError, json.JSONDecodeError, TypeError):
        return fallback(request.language, "The guide service did not return a usable suggestion. Please try again.")
