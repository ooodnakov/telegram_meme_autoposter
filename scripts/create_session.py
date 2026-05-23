"""Create Telegram session file for Telethon.

Run this locally (not in Docker) with your own Python environment.

Usage:
    1. Set TELEGRAM_API_ID, TELEGRAM_API_HASH env vars (from https://my.telegram.org/apps)
    2. Optionally set TELEGRAM_SESSION_USERNAME (default: ooodnakov)
    3. Run: python scripts/create_session.py
    4. Enter phone number and verification code when prompted
    5. A '<USERNAME>.session' file will be created
    6. Mount it in docker-compose.yaml volume

Environment variables:
    TELEGRAM_API_ID       - From https://my.telegram.org/apps (required)
    TELEGRAM_API_HASH     - From https://my.telegram.org/apps (required)
    TELEGRAM_SESSION_USERNAME - Session filename prefix (default: ooodnakov)

"""

import os
from pathlib import Path

USERNAME = os.getenv("TELEGRAM_SESSION_USERNAME", "ooodnakov")
SESSION_FILE = f"{USERNAME}.session"


def main() -> None:
    api_id = os.getenv("TELEGRAM_API_ID")
    api_hash = os.getenv("TELEGRAM_API_HASH")

    if not api_id or not api_hash:
        print("Error: Set TELEGRAM_API_ID and TELEGRAM_API_HASH env vars")
        print("Get them from: https://my.telegram.org/apps")
        return

    from telethon import TelegramClient

    print(f"Creating session for {USERNAME}...")
    print(f"Session file: {SESSION_FILE}")

    client = TelegramClient(SESSION_FILE, int(api_id), api_hash)

    async def run() -> None:
        await client.start()
        me = await client.get_me()
        print(f"\n✓ Success! Logged in as: {me.first_name} ({me.username})")
        print(f"Session saved to: {SESSION_FILE}")
        print(f"File size: {os.path.getsize(SESSION_FILE)} bytes")

    client.loop.run_until_complete(run())


if __name__ == "__main__":
    main()