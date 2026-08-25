"""Stable Prompt Optimization kernel errors shared by persistence modules."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any


class KernelError(Exception):
    """Stable error returned across the local RPC boundary."""

    def __init__(self, code: str, message: str, details: Mapping[str, Any] | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = dict(details or {})
