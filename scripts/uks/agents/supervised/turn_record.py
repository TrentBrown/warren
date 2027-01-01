"""Expected turn summaries for the pinned one-turn app-server protocol."""

from wire import require


def turn_record(record, *, completed):
    require(type(record) is dict and record.get("error") is None)
    require(type(record.get("id")) is str and record["id"].strip())
    for key in ("startedAt", "completedAt", "durationMs"):
        number = record.get(key)
        require(number is None or (type(number) is int and 0 <= number < 2**63))
    items = record.get("items")
    require(type(items) is list)
    if not completed:
        require(record.get("status") == "inProgress")
        require(record.get("itemsView") == "notLoaded" and not items)
        return
    require(record.get("status") == "completed")
    require(record.get("itemsView") == "summary" and len(items) == 1)
    message = items[0]
    require(type(message) is dict and message.get("type") == "agentMessage")
    require(type(message.get("id")) is str and message["id"].strip())
    require(type(message.get("text")) is str and message["text"].strip())
    require(all(message.get(key) is None for key in ("status", "error", "exitCode")))
    require(message.get("phase") in (None, "final_answer"))
