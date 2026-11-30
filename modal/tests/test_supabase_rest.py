from __future__ import annotations

import json

import pytest

from jobs.tag_concepts import load_active_graph
from lib.concept_tagging import build_llm_prompt
from lib.supabase_rest import SupabaseRest, SupabaseRestError, quote_in_list


class FakeResponse:
    def __init__(self, status_code=200, data=None, text=""):
        self.status_code = status_code
        self._data = data
        self.content = b"" if data is None else json.dumps(data).encode()
        self.text = text

    def json(self):
        return self._data


class FakeHttp:
    def __init__(self, response):
        self.response = response
        self.calls = []

    def request(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        return self.response


def test_select_patch_insert_send_service_key_and_return_rows():
    http = FakeHttp(FakeResponse(data=[{"id": "x"}]))
    rest = SupabaseRest("https://p.supabase.co/", "service", http=http)
    assert rest.select("books", {"class_id": "eq.c"}) == [{"id": "x"}]
    rest.patch("books", {"id": "eq.x"}, {"status": "ready"})
    rest.insert("quiz_items", [{"stem": "q"}])

    (m1, url1, kw1), (m2, _, kw2), (m3, url3, kw3) = http.calls
    assert (m1, url1) == ("GET", "https://p.supabase.co/rest/v1/books")
    assert kw1["params"] == {"class_id": "eq.c"} and kw1["json"] is None
    assert kw1["headers"]["apikey"] == "service" and kw1["headers"]["Authorization"] == "Bearer service"
    assert kw1["headers"]["Prefer"] == "return=representation"
    assert m2 == "PATCH" and kw2["json"] == {"status": "ready"}
    assert (m3, url3) == ("POST", "https://p.supabase.co/rest/v1/quiz_items") and kw3["json"] == [{"stem": "q"}]


def test_errors_raise_without_leaking_the_key_and_empty_bodies_are_lists():
    rest = SupabaseRest("https://p.supabase.co", "service-secret", http=FakeHttp(FakeResponse(403, text="permission denied")))
    with pytest.raises(SupabaseRestError) as info:
        rest.select("books", {})
    assert "403" in str(info.value) and "permission denied" in str(info.value)
    assert "service-secret" not in str(info.value)

    empty = SupabaseRest("https://p.supabase.co", "k", http=FakeHttp(FakeResponse(204)))
    assert empty.patch("books", {"id": "eq.x"}, {}) == []
    assert empty.insert("books", []) == []


def test_unfiltered_patch_is_refused_and_from_env(monkeypatch):
    rest = SupabaseRest("https://p", "k", http=FakeHttp(FakeResponse()))
    with pytest.raises(ValueError):
        rest.patch("books", {}, {"status": "x"})
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_KEY", raising=False)
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_URL", "https://p")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "k")
    assert isinstance(SupabaseRest.from_env(http=FakeHttp(FakeResponse())), SupabaseRest)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY")
    with pytest.raises(ValueError):
        SupabaseRest.from_env()


def test_quote_in_list():
    assert quote_in_list(["a", 'b"c']) == 'in.("a","b\\"c")'


class FakeRest:
    def __init__(self, rows):
        self.rows = rows
        self.params = None

    def select(self, table, params):
        self.params = (table, params)
        return self.rows


def test_load_active_graph_for_tagging():
    spec = {"course": "Intro ML", "concepts": [{"id": "a", "name": "A"}], "edges": []}
    rest = FakeRest([{"spec": spec, "version": 2}])
    assert load_active_graph(rest, "c1") == spec
    assert rest.params == ("concept_graphs", {"class_id": "eq.c1", "is_active": "eq.true", "select": "spec,version"})
    for rows in ([], [{"spec": {"concepts": []}}], [{"spec": None}]):
        with pytest.raises(ValueError):
            load_active_graph(FakeRest(rows), "c1")


def test_tagging_prompt_names_the_course_only_when_given():
    concepts = [{"id": "a", "name": "A"}]
    assert "from deep-learning lecture material" in build_llm_prompt("t", concepts, [])
    assert "from Intro ML course lecture material" in build_llm_prompt("t", concepts, [], "Intro ML")
