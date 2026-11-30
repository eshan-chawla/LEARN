"""Shared fakes for the authoring job tests (no network)."""
from __future__ import annotations

import copy
from typing import Any, Callable, Dict, List


class FakeSupabase:
    """Records every call. `tables` answers selects by table name (a list, or a callable taking
    params); `fail_on` makes the named operation ('select:<table>', 'patch:<table>', 'insert:<table>')
    raise."""

    def __init__(self, tables: Dict[str, Any] | None = None, fail_on: set | None = None, patch_returns: List[Any] | None = None):
        self.tables = tables or {}
        self.fail_on = fail_on or set()
        self.selects: List[tuple] = []
        self.patches: List[tuple] = []
        self.inserts: List[tuple] = []
        self.patch_returns = patch_returns

    def select(self, table: str, params: Dict[str, str]) -> List[Dict[str, Any]]:
        self.selects.append((table, dict(params)))
        if f"select:{table}" in self.fail_on:
            raise RuntimeError(f"select {table} failed")
        rows = self.tables.get(table, [])
        if callable(rows):
            rows = rows(params)
        return copy.deepcopy(rows)

    def patch(self, table: str, params: Dict[str, str], body: Dict[str, Any]) -> List[Dict[str, Any]]:
        self.patches.append((table, dict(params), copy.deepcopy(body)))
        if f"patch:{table}" in self.fail_on:
            raise RuntimeError(f"patch {table} failed")
        if self.patch_returns is not None:
            return self.patch_returns
        return [{"id": "row"}]

    def insert(self, table: str, rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        self.inserts.append((table, copy.deepcopy(rows)))
        if f"insert:{table}" in self.fail_on:
            raise RuntimeError(f"insert {table} failed")
        return [dict(row, id=f"id{i}") for i, row in enumerate(rows)]

    def patches_for(self, table: str) -> List[Dict[str, Any]]:
        return [body for name, _, body in self.patches if name == table]


class ScriptedComplete:
    """Answers each prompt with the first responder whose marker appears in the prompt."""

    def __init__(self, responders: List[tuple]):
        self.responders = responders  # [(marker, reply-or-callable-or-exception)]
        self.prompts: List[str] = []

    def __call__(self, prompt: str) -> str:
        self.prompts.append(prompt)
        for marker, reply in self.responders:
            if marker in prompt:
                if isinstance(reply, Exception):
                    raise reply
                return reply(prompt) if callable(reply) else reply
        raise AssertionError(f"no scripted reply for prompt: {prompt[:120]}")


def fixed_now() -> str:
    return "2026-12-01T00:00:00+00:00"


Responder = Callable[[str], str]
