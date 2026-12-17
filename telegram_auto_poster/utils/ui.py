"""Utilities for constructing Telegram UI elements."""

from collections.abc import Iterable

from telegram import InlineKeyboardButton, InlineKeyboardMarkup
from telegram_auto_poster.utils.i18n import _

# Callback data constants
CALLBACK_OK = "/ok"
CALLBACK_SCHEDULE = "/schedule"
CALLBACK_PUSH = "/push"
CALLBACK_NOTOK = "/notok"
CALLBACK_RESTORE = "/restore"
CALLBACK_COMMENT = "/comment"
CALLBACK_UNDO_SCHEDULE = "/undo_sched"
CALLBACK_RESCHEDULE = "/resched"
CALLBACK_RESCHEDULE_PRESET = "/resched_p"
CALLBACK_OPEN_SCHEDULE = "/sch_open"
CALLBACK_UNDO_BATCH = "/undo_batch"
CALLBACK_SEND_BATCH = "/send_batch"
CALLBACK_CONFIRM_DELETE_BATCH = "/confirm_del_batch"
CALLBACK_CONFIRM_RESET_STATS = "/confirm_reset_stats"
CALLBACK_STATUS_ACTION = "/status_act"
CALLBACK_NOOP = "/noop"


def comment_enabled_from_message(message: object) -> bool:
    """Read the comment toggle state encoded in a review message keyboard.

    Review messages carry the state in the callback data so the setting survives
    until the admin presses Push without introducing another storage dependency.
    New or legacy messages default to comments enabled.
    """
    markup = getattr(message, "reply_markup", None)
    for row in getattr(markup, "inline_keyboard", ()):
        for button in row:
            callback_data = getattr(button, "callback_data", "")
            if callback_data == f"{CALLBACK_COMMENT}:0":
                return False
            if callback_data == f"{CALLBACK_COMMENT}:1":
                return True
    return True


def approval_keyboard(
    target_channels: Iterable[str] | None = None,
    prompt_channel: bool = False,
    comment_enabled: bool = True,
    include_comment: bool = True,
) -> InlineKeyboardMarkup:
    """Return the approval keyboard markup.

    When ``prompt_channel`` is ``True`` and multiple ``target_channels`` are
    provided, separate push buttons for each channel and an "all" option are
    included. Otherwise a single push button is shown.
    """
    rows = [
        [
            InlineKeyboardButton(_("📦 Send to batch"), callback_data=CALLBACK_OK),
            InlineKeyboardButton(_("⏰ Schedule"), callback_data=CALLBACK_SCHEDULE),
        ]
    ]
    channels = list(target_channels or [])
    if prompt_channel and len(channels) > 1:
        for ch in channels:
            rows.append(
                [
                    InlineKeyboardButton(
                        _("🚀 Push to {channel}").format(channel=ch),
                        callback_data=f"{CALLBACK_PUSH}:{ch}",
                    )
                ]
            )
        rows.append(
            [
                InlineKeyboardButton(
                    _("🚀 Push to all"), callback_data=f"{CALLBACK_PUSH}:all"
                ),
                InlineKeyboardButton(_("🗑 Trash"), callback_data=CALLBACK_NOTOK),
            ]
        )
    else:
        rows.append(
            [
                InlineKeyboardButton(_("🚀 Push"), callback_data=CALLBACK_PUSH),
                InlineKeyboardButton(_("🗑 Trash"), callback_data=CALLBACK_NOTOK),
            ]
        )
    if include_comment:
        toggle_label = (
            _("✍️ Attribution: ON") if comment_enabled else _("✍️ Attribution: OFF")
        )
        rows.append(
            [
                InlineKeyboardButton(
                    toggle_label,
                    callback_data=f"{CALLBACK_COMMENT}:{int(comment_enabled)}",
                )
            ]
        )
    return InlineKeyboardMarkup(rows)


def scheduled_result_keyboard(
    entries: Iterable[tuple[int, str]],
) -> InlineKeyboardMarkup:
    """Return the keyboard shown after a post has been scheduled.

    ``entries`` are ``(timestamp, file_name)`` pairs; every scheduled file gets
    its own undo and reschedule buttons so a multi-file post can be rolled back
    item by item without truncating long filenames on mobile screens.
    """
    entry_list = list(entries)
    single = len(entry_list) == 1
    rows = []
    for idx, (timestamp, _name) in enumerate(entry_list, start=1):
        undo_label = _("↩️ Undo") if single else _("↩️ Undo #{idx}").format(idx=idx)
        resched_label = (
            _("⏰ Reschedule") if single else _("⏰ Reschedule #{idx}").format(idx=idx)
        )
        rows.append(
            [
                InlineKeyboardButton(
                    undo_label,
                    callback_data=f"{CALLBACK_UNDO_SCHEDULE}:{timestamp}",
                ),
                InlineKeyboardButton(
                    resched_label,
                    callback_data=f"{CALLBACK_RESCHEDULE}:{timestamp}",
                ),
            ]
        )
    rows.append(
        [
            InlineKeyboardButton(
                _("📅 Scheduled posts"), callback_data=CALLBACK_OPEN_SCHEDULE
            )
        ]
    )
    return InlineKeyboardMarkup(rows)


def reschedule_presets_keyboard(timestamp: int) -> InlineKeyboardMarkup:
    """Return quick inline time presets for rescheduling a post."""
    prefix = f"{CALLBACK_RESCHEDULE_PRESET}:{timestamp}"
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton(_("⏰ +1h"), callback_data=f"{prefix}:1h"),
                InlineKeyboardButton(_("⏰ +3h"), callback_data=f"{prefix}:3h"),
                InlineKeyboardButton(_("⏭ Next slot"), callback_data=f"{prefix}:next"),
            ],
            [
                InlineKeyboardButton(
                    _("🌆 Today 20:00"), callback_data=f"{prefix}:eve"
                ),
                InlineKeyboardButton(
                    _("🌅 Tomorrow 10:00"), callback_data=f"{prefix}:tom"
                ),
            ],
            [
                InlineKeyboardButton(_("✖️ Cancel"), callback_data=f"{prefix}:cancel"),
            ],
        ]
    )


def batch_result_keyboard() -> InlineKeyboardMarkup:
    """Return the keyboard shown after a post has been added to the batch."""

    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton(_("↩️ Undo"), callback_data=CALLBACK_UNDO_BATCH),
                InlineKeyboardButton(
                    _("🚀 Send batch"), callback_data=CALLBACK_SEND_BATCH
                ),
            ]
        ]
    )


def trashed_keyboard() -> InlineKeyboardMarkup:
    """Return keyboard markup for trashed items."""

    return InlineKeyboardMarkup(
        [[InlineKeyboardButton(_("♻️ Restore"), callback_data=CALLBACK_RESTORE)]]
    )


def confirm_action_keyboard(
    confirm_data: str,
    cancel_data: str,
    confirm_label: str,
) -> InlineKeyboardMarkup:
    """Return a two-button confirmation keyboard for destructive actions."""

    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton(confirm_label, callback_data=confirm_data),
                InlineKeyboardButton(_("❌ Cancel"), callback_data=cancel_data),
            ]
        ]
    )


def status_panel_keyboard(
    *,
    is_paused: bool,
    has_batch: bool,
) -> InlineKeyboardMarkup:
    """Return the admin control-panel keyboard for ``/status``."""

    rows: list[list[InlineKeyboardButton]] = [
        [
            InlineKeyboardButton(
                _("📅 Queue"), callback_data=f"{CALLBACK_STATUS_ACTION}:sch"
            ),
            InlineKeyboardButton(
                _("📦 Batch"), callback_data=f"{CALLBACK_STATUS_ACTION}:batch"
            ),
        ]
    ]
    control_row: list[InlineKeyboardButton] = [
        InlineKeyboardButton(
            _("▶️ Resume") if is_paused else _("⏸ Pause"),
            callback_data=(
                f"{CALLBACK_STATUS_ACTION}:resume"
                if is_paused
                else f"{CALLBACK_STATUS_ACTION}:pause"
            ),
        )
    ]
    if has_batch:
        control_row.append(
            InlineKeyboardButton(
                _("🚀 Send batch"), callback_data=f"{CALLBACK_STATUS_ACTION}:send_batch"
            )
        )
    rows.append(control_row)
    rows.append(
        [
            InlineKeyboardButton(
                _("📊 Stats"), callback_data=f"{CALLBACK_STATUS_ACTION}:stats"
            ),
            InlineKeyboardButton(
                _("🔄 Refresh"), callback_data=f"{CALLBACK_STATUS_ACTION}:refresh"
            ),
        ]
    )
    return InlineKeyboardMarkup(rows)


def schedule_browser_keyboard(
    index: int,
    *,
    total: int | None = None,
    target_channels: Iterable[str] | None = None,
    prompt_channel: bool = False,
) -> InlineKeyboardMarkup:
    """Return inline controls for the scheduled-post browser."""

    rows: list[list[InlineKeyboardButton]] = []
    if total is None or total > 1:
        nav_row = [
            InlineKeyboardButton(_("◀️ Prev"), callback_data=f"/sch_prev:{index}"),
        ]
        if total is not None:
            nav_row.append(
                InlineKeyboardButton(
                    f"{index + 1} / {total}", callback_data=CALLBACK_NOOP
                )
            )
        nav_row.append(
            InlineKeyboardButton(_("Next ▶️"), callback_data=f"/sch_next:{index}")
        )
        rows.append(nav_row)

    channels = list(target_channels or [])
    if prompt_channel and len(channels) > 1:
        for ch in channels:
            rows.append(
                [
                    InlineKeyboardButton(
                        _("🚀 Push {channel}").format(channel=ch),
                        callback_data=f"/sch_push:{index}:{ch}",
                    )
                ]
            )
        rows.append(
            [
                InlineKeyboardButton(
                    _("🚀 Push all"), callback_data=f"/sch_push:{index}:all"
                ),
                InlineKeyboardButton(
                    _("⏰ Reschedule"), callback_data=f"/sch_resched:{index}"
                ),
                InlineKeyboardButton(
                    _("🗑 Unschedule"), callback_data=f"/sch_unschedule:{index}"
                ),
            ]
        )
    else:
        rows.append(
            [
                InlineKeyboardButton(_("🚀 Push"), callback_data=f"/sch_push:{index}"),
                InlineKeyboardButton(
                    _("⏰ Reschedule"), callback_data=f"/sch_resched:{index}"
                ),
                InlineKeyboardButton(
                    _("🗑 Unschedule"), callback_data=f"/sch_unschedule:{index}"
                ),
            ]
        )
    return InlineKeyboardMarkup(rows)


def batch_browser_keyboard(
    index: int,
    *,
    total: int | None = None,
    target_channels: Iterable[str] | None = None,
    prompt_channel: bool = False,
) -> InlineKeyboardMarkup:
    """Return inline controls for the batch browser."""

    rows: list[list[InlineKeyboardButton]] = []
    if total is None or total > 1:
        nav_row = [
            InlineKeyboardButton(_("◀️ Prev"), callback_data=f"/batch_prev:{index}"),
        ]
        if total is not None:
            nav_row.append(
                InlineKeyboardButton(
                    f"{index + 1} / {total}", callback_data=CALLBACK_NOOP
                )
            )
        nav_row.append(
            InlineKeyboardButton(_("Next ▶️"), callback_data=f"/batch_next:{index}")
        )
        rows.append(nav_row)

    channels = list(target_channels or [])
    if prompt_channel and len(channels) > 1:
        for ch in channels:
            rows.append(
                [
                    InlineKeyboardButton(
                        _("🚀 Push {channel}").format(channel=ch),
                        callback_data=f"/batch_push:{index}:{ch}",
                    )
                ]
            )
        rows.append(
            [
                InlineKeyboardButton(
                    _("🚀 Push all"), callback_data=f"/batch_push:{index}:all"
                ),
                InlineKeyboardButton(
                    _("🗑 Remove"), callback_data=f"/batch_remove:{index}"
                ),
            ]
        )
    else:
        rows.append(
            [
                InlineKeyboardButton(
                    _("🚀 Push"), callback_data=f"/batch_push:{index}"
                ),
                InlineKeyboardButton(
                    _("🗑 Remove"), callback_data=f"/batch_remove:{index}"
                ),
            ]
        )
    rows.append(
        [
            InlineKeyboardButton(
                _("📦 Send entire batch"), callback_data="/batch_sendall:0"
            )
        ]
    )
    return InlineKeyboardMarkup(rows)
