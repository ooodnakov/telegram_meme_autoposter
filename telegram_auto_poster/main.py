"""Application entry point for running the bot and client together."""

import asyncio
import signal
from pathlib import Path
from typing import Any

from telegram_auto_poster.bot.bot import TelegramMemeBot
from telegram_auto_poster.client.client import TelegramMemeClient
from telegram_auto_poster.config import get_config
from telegram_auto_poster.utils.caption import configure_gemini
from telegram_auto_poster.utils.logger_setup import setup_logger
from telegram_auto_poster.utils.stats import stats

# Setup logger
logger = setup_logger()


async def main() -> None:
    """Run the Telegram Meme Autoposter."""
    Path("photos").mkdir(exist_ok=True)
    Path("videos").mkdir(exist_ok=True)

    config = get_config()
    configure_gemini()
    await stats.initialize()

    bot: TelegramMemeBot | None = None
    client: TelegramMemeClient | None = None
    client_task: asyncio.Task[None] | None = None
    stop_task: asyncio.Task[bool] | None = None

    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    registered_loop_signals: list[signal.Signals] = []
    previous_signal_handlers: dict[signal.Signals, Any] = {}

    def signal_handler() -> None:
        """Trigger shutdown of background tasks on termination signals."""
        if not stop_event.is_set():
            logger.info("Received shutdown signal, stopping...")
            stop_event.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, signal_handler)
            registered_loop_signals.append(sig)
        except NotImplementedError:
            try:
                previous_signal_handlers[sig] = signal.getsignal(sig)
                signal.signal(
                    sig,
                    lambda *_args: loop.call_soon_threadsafe(signal_handler),
                )
            except (ValueError, OSError) as exc:
                logger.debug(f"Could not register fallback handler for {sig}: {exc}")

    try:
        bot = TelegramMemeBot(config)
        application = await bot.setup()
        client = TelegramMemeClient(application, config)

        await bot.start_polling()
        client_task = asyncio.create_task(client.start(), name="telegram_client")
        stop_task = asyncio.create_task(stop_event.wait(), name="shutdown_signal")
        logger.info("Bot started, press CTRL+C to stop")

        done, _ = await asyncio.wait(
            {client_task, stop_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        if client_task in done and not client_task.cancelled():
            exc = client_task.exception()
            if exc is not None:
                raise exc

    except asyncio.CancelledError:
        logger.info("Main task cancelled, stopping...")
        raise
    except Exception as e:
        logger.exception(f"An error occurred: {e}")
    finally:
        logger.info("Shutting down...")
        for sig in registered_loop_signals:
            try:
                loop.remove_signal_handler(sig)
            except (NotImplementedError, RuntimeError):
                pass
        for sig, prev_handler in previous_signal_handlers.items():
            try:
                signal.signal(sig, prev_handler)
            except (ValueError, OSError):
                pass

        if stop_task is not None and not stop_task.done():
            stop_task.cancel()

        if client is not None:
            try:
                await client.stop()
            except Exception as exc:
                logger.error(f"Error stopping client: {exc}")

        if client_task is not None and not client_task.done():
            client_task.cancel()

        tasks_to_await = [t for t in (client_task, stop_task) if t is not None]
        if tasks_to_await:
            await asyncio.gather(*tasks_to_await, return_exceptions=True)

        if bot is not None:
            try:
                await bot.stop()
            except Exception as exc:
                logger.error(f"Error stopping bot: {exc}")

        try:
            await stats.force_save()
        except Exception as exc:
            logger.error(f"Error saving stats during shutdown: {exc}")

        logger.info("Shutdown complete")


if __name__ == "__main__":
    asyncio.run(main())
