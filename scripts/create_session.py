"""Create Telegram session file for Telethon.

Run this locally (not in Docker) with your own Python environment.

Usage:
    1. Set TELEGRAM_API_ID, TELEGRAM_API_HASH env vars (from https://my.telegram.org/apps)
    2. Optionally set TELEGRAM_SESSION_USERNAME (default: session)
    3. Run: python scripts/create_session.py
    4. Enter phone number and verification code when prompted
    5. A '<USERNAME>.session' file will be created
    6. Mount it in docker-compose.yaml volume

Environment variables:
    TELEGRAM_API_ID           - From https://my.telegram.org/apps (required)
    TELEGRAM_API_HASH         - From https://my.telegram.org/apps (required)
    TELEGRAM_SESSION_USERNAME - Session filename prefix (default: session)
"""

import asyncio
import inspect
import os
import sys


def _resolve_session_file() -> tuple[str, str]:
    username = (
        os.getenv("TELEGRAM_SESSION_USERNAME")
        or os.getenv("TELEGRAM_USERNAME")
        or "session"
    )
    session_file = username if username.endswith(".session") else f"{username}.session"
    return username, session_file


async def _create_session(session_file: str, api_id: int, api_hash: str) -> None:
    from telethon import TelegramClient

    client = TelegramClient(session_file, api_id, api_hash)
    try:
        start_result = client.start()
        if inspect.isawaitable(start_result):
            await start_result
        me = await client.get_me()
    finally:
        await client.disconnect()

    first_name = getattr(me, "first_name", None) or "Unknown"
    raw_username = getattr(me, "username", None)
    username_display = f"@{raw_username}" if raw_username else "no username"
    print(f"\nSuccess! Logged in as: {first_name} ({username_display})")
    print(f"Session saved to: {session_file}")
    if os.path.exists(session_file):
        print(f"File size: {os.path.getsize(session_file)} bytes")


def main() -> None:
    api_id_raw = os.getenv("TELEGRAM_API_ID")
    api_hash = os.getenv("TELEGRAM_API_HASH")

    if not api_id_raw or not api_hash:
        print(
            "Error: Set TELEGRAM_API_ID and TELEGRAM_API_HASH env vars",
            file=sys.stderr,
        )
        print("Get them from: https://my.telegram.org/apps", file=sys.stderr)
        sys.exit(1)

    try:
        api_id = int(api_id_raw)
    except ValueError:
        print(
            f"Error: TELEGRAM_API_ID must be an integer, got {api_id_raw!r}",
            file=sys.stderr,
        )
        sys.exit(1)

    username, session_file = _resolve_session_file()
    print(f"Creating session for {username}...")
    print(f"Session file: {session_file}")

    asyncio.run(_create_session(session_file, api_id, api_hash))


if __name__ == "__main__":
    main()
