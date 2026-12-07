"""Pure rules for service modes; they never change existing slots or bookings."""


def allocation_allowed(mode: str, allocation: str) -> bool:
    if mode == "appointment_only":
        return allocation in {"appointment", "recovery"}
    if mode == "queue_only":
        return allocation == "walk_in"
    return mode == "hybrid"


def effective_walk_in_frequency(mode: str, chosen: int) -> int:
    if mode == "appointment_only":
        return 0
    if mode == "queue_only":
        return 1
    return chosen
