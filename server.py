import base64
import hashlib
import hmac
import json
import os
import ssl
import tempfile
import time
import urllib.error
import urllib.request

import certifi
import firebase_admin
from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from firebase_admin import auth as firebase_auth, firestore
from faster_whisper import WhisperModel
from pydantic import BaseModel, Field
from practice_api import router as practice_router

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://gatherwords.expo.app",
        "http://localhost:8081",
        "http://localhost:19006",
    ],
    allow_origin_regex=(
        r"^https://gatherwords--[a-z0-9-]+\.expo\.app$"
        r"|^http://(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3})(:\d+)?$"
    ),
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(practice_router)
model = WhisperModel("small", device="cpu", compute_type="int8")


class LinqSendRequest(BaseModel):
    contactId: str = Field(min_length=1, max_length=1500, pattern=r"^[^/]+$")
    phoneNumber: str
    text: str


def linq_request(url: str, payload: dict):
    api_key = os.environ.get("LINQ_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="LINQ_API_KEY is not configured on the server.")

    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(
            request,
            timeout=20,
            context=ssl.create_default_context(cafile=certifi.where()),
        ) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8")
        try:
            detail = json.loads(body).get("message") or json.loads(body).get("detail") or body
        except json.JSONDecodeError:
            detail = body
        raise HTTPException(status_code=error.code, detail=detail) from error
    except urllib.error.URLError as error:
        raise HTTPException(status_code=502, detail="Could not reach Linq.") from error


def verify_linq_webhook(raw_body: bytes, headers) -> None:
    secret = os.environ.get("LINQ_WEBHOOK_SECRET")
    webhook_id = headers.get("webhook-id")
    timestamp = headers.get("webhook-timestamp")
    signatures = headers.get("webhook-signature", "")
    if not secret or not webhook_id or not timestamp or not signatures:
        raise HTTPException(status_code=401, detail="Missing or invalid Linq webhook signature.")

    try:
        if abs(time.time() - int(timestamp)) > 300:
            raise ValueError("Webhook timestamp is too old.")
        key = base64.b64decode(secret.removeprefix("whsec_"))
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=401, detail="Invalid Linq webhook signature.") from error

    signed_content = b".".join([webhook_id.encode(), timestamp.encode(), raw_body])
    expected = base64.b64encode(hmac.new(key, signed_content, hashlib.sha256).digest()).decode()
    valid = any(
        signature.startswith("v1,") and hmac.compare_digest(expected, signature[3:])
        for signature in signatures.split(" ")
    )
    if not valid:
        raise HTTPException(status_code=401, detail="Invalid Linq webhook signature.")


def get_firestore_client():
    try:
        firebase_admin.get_app()
    except ValueError:
        firebase_admin.initialize_app()
    return firestore.client()


def get_authenticated_user_id(authorization: str) -> str:
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Sign in to use this service.")

    try:
        try:
            firebase_admin.get_app()
        except ValueError:
            firebase_admin.initialize_app()
        decoded_token = firebase_auth.verify_id_token(authorization[7:])
    except (ValueError, firebase_auth.InvalidIdTokenError) as error:
        raise HTTPException(status_code=401, detail="Your session expired. Sign in again.") from error

    user_id = decoded_token.get("uid")
    if not isinstance(user_id, str) or not user_id:
        raise HTTPException(status_code=401, detail="Your session is invalid. Sign in again.")
    return user_id


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/linq/send")
async def send_linq_message(
    message: LinqSendRequest,
    authorization: str = Header(default=""),
):
    user_id = get_authenticated_user_id(authorization)
    phone_number = message.phoneNumber.strip()
    text = message.text.strip()
    if not phone_number.startswith("+") or not phone_number[1:].isdigit():
        raise HTTPException(status_code=400, detail="Use an E.164 phone number, such as +14165551234.")
    if not text:
        raise HTTPException(status_code=400, detail="Enter a message.")

    contact = (
        get_firestore_client()
        .collection("users")
        .document(user_id)
        .collection("contacts")
        .document(message.contactId)
        .get()
    )
    if not contact.exists:
        raise HTTPException(status_code=404, detail="Contact not found.")
    contact_data = contact.to_dict() or {}
    if contact_data.get("phoneNumber") != phone_number:
        raise HTTPException(status_code=403, detail="This phone number does not match your contact.")

    content = {"parts": [{"type": "text", "value": text}]}
    chat_id = contact_data.get("linqChatId")
    if isinstance(chat_id, str) and chat_id:
        result = linq_request(
            f"https://api.linqapp.com/api/partner/v3/chats/{chat_id}/messages",
            {"message": content},
        )
    else:
        from_number = os.environ.get("LINQ_PHONE_NUMBER")
        if not from_number:
            raise HTTPException(status_code=500, detail="LINQ_PHONE_NUMBER is not configured on the server.")
        result = linq_request(
            "https://api.linqapp.com/api/partner/v3/chats",
            {"from": from_number, "to": [phone_number], "message": content},
        )

    return {
        "chatId": result.get("chat_id") or result.get("chat", {}).get("id"),
        "messageId": result.get("id") or result.get("message", {}).get("id"),
    }


@app.post("/linq/webhook")
async def receive_linq_webhook(request: Request):
    raw_body = await request.body()
    verify_linq_webhook(raw_body, request.headers)

    try:
        event = json.loads(raw_body)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=400, detail="Invalid webhook JSON.") from error

    if event.get("event_type") != "message.received":
        return {"received": True, "stored": False}

    data = event.get("data", {})
    sender = data.get("sender_handle", {}).get("handle")
    message_id = data.get("id")
    chat_id = data.get("chat", {}).get("id")
    text = "\n".join(
        part.get("value", "")
        for part in data.get("parts", [])
        if part.get("type") == "text" and isinstance(part.get("value"), str)
    ).strip()
    if not sender or not message_id or not text:
        return {"received": True, "stored": False}

    database = get_firestore_client()
    matching_contacts = database.collection_group("contacts").where("phoneNumber", "==", sender).stream()
    stored = False
    for contact in matching_contacts:
        contact_data = contact.to_dict() or {}
        contact.reference.set({"linqChatId": chat_id}, merge=True)
        message_data = {
            "text": text,
            "direction": "inbound",
            "status": "sent",
            "linqMessageId": message_id,
            "createdAt": int(time.time() * 1000),
        }
        message_reference = contact.reference.collection("messages").document(message_id)
        existing_message = message_reference.get()
        existing_data = existing_message.to_dict() or {}
        existing_language = existing_data.get("language")
        inbound_language = contact_data.get("inboundLanguage")
        if isinstance(existing_language, str):
            message_data["language"] = existing_language
        elif isinstance(inbound_language, str):
            message_data["language"] = inbound_language
        message_reference.set(message_data, merge=True)
        stored = True

    return {"received": True, "stored": stored}


@app.post("/transcribe")
async def transcribe(
    audio: UploadFile = File(...),
    language: str = Form("en"),
    authorization: str = Header(default=""),
):
    get_authenticated_user_id(authorization)
    suffix = os.path.splitext(audio.filename or ".m4a")[1]
    path = ""

    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temporary_file:
            temporary_file.write(await audio.read())
            path = temporary_file.name

        segments, _ = model.transcribe(path, language=language, vad_filter=True, beam_size=5)
        text = " ".join(segment.text.strip() for segment in segments).strip()
        return {"text": text}
    finally:
        if path and os.path.exists(path):
            os.unlink(path)
