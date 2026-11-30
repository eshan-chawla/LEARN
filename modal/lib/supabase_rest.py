"""Minimal PostgREST client for Modal jobs (service-role key, bypasses RLS).

    rest = SupabaseRest.from_env()
    rest.select("books", {"class_id": "eq.<id>", "select": "id,title"})
    rest.patch("concept_graph_drafts", {"id": "eq.<id>"}, {"status": "ready"})
    rest.insert("quiz_items", [{...}, {...}])

`http` is anything with httpx's module-level `request(method, url, *, params, headers, json,
timeout)` signature, so tests pass a fake and never touch the network.
"""

from __future__ import annotations

import os
from typing import Any, Dict, List, Mapping, Sequence


class SupabaseRestError(RuntimeError):
    """A PostgREST call failed. The message never contains the service key."""


def quote_in_list(values: Sequence[str]) -> str:
    """PostgREST `in.(...)` operand with every value double-quoted, e.g. in.("a","b")."""
    escaped = ['"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"' for value in values]
    return f"in.({','.join(escaped)})"


class SupabaseRest:
    def __init__(self, url: str, service_key: str, *, http: Any = None, timeout: float = 30.0) -> None:
        if not url or not service_key:
            raise ValueError("SupabaseRest needs a URL and a service key")
        self._base = url.rstrip("/") + "/rest/v1"
        self._headers = {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        }
        self._http = http
        self._timeout = timeout

    @classmethod
    def from_env(cls, *, http: Any = None) -> "SupabaseRest":
        url = os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or ""
        key = os.environ.get("SUPABASE_SERVICE_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
        if not url or not key:
            raise ValueError("Set SUPABASE_URL and SUPABASE_SERVICE_KEY")
        return cls(url, key, http=http)

    def _request(self, method: str, table: str, *, params: Mapping[str, str] | None = None, body: Any = None) -> List[Dict[str, Any]]:
        http = self._http
        if http is None:
            import httpx

            http = httpx
        response = http.request(
            method,
            f"{self._base}/{table}",
            params=dict(params or {}),
            headers=self._headers,
            json=body,
            timeout=self._timeout,
        )
        status = int(getattr(response, "status_code", 200))
        if status >= 400:
            detail = str(getattr(response, "text", "") or "")[:300]
            raise SupabaseRestError(f"Supabase {method} {table} failed ({status}): {detail}")
        content = getattr(response, "content", b"")
        if not content:
            return []
        data = response.json()
        if data is None:
            return []
        return data if isinstance(data, list) else [data]

    def select(self, table: str, params: Mapping[str, str]) -> List[Dict[str, Any]]:
        return self._request("GET", table, params=params)

    def patch(self, table: str, params: Mapping[str, str], body: Mapping[str, Any]) -> List[Dict[str, Any]]:
        if not params:
            raise ValueError("Refusing an unfiltered PATCH")
        return self._request("PATCH", table, params=params, body=dict(body))

    def insert(self, table: str, rows: Sequence[Mapping[str, Any]]) -> List[Dict[str, Any]]:
        if not rows:
            return []
        return self._request("POST", table, body=[dict(row) for row in rows])
