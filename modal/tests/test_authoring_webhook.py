from __future__ import annotations

import pytest

from webhooks.authoring import authoring_webhook_impl

SECRET = "test-secret"


@pytest.fixture(autouse=True)
def webhook_secret(monkeypatch):
    monkeypatch.setenv("MODAL_WEBHOOK_SECRET", SECRET)


class Recorder:
    def __init__(self):
        self.drafts = []
        self.quizzes = []

    def draft(self, *args):
        self.drafts.append(args)

    def quiz(self, *args):
        self.quizzes.append(args)

    def call(self, data):
        return authoring_webhook_impl(data, enqueue_draft_graph=self.draft, enqueue_generate_quiz=self.quiz)


def draft_body(**overrides):
    data = {"webhook_secret": SECRET, "task": "draft_graph", "draft_id": "d1", "class_id": "c1", "mode": "extend"}
    data.update(overrides)
    return data


def quiz_body(**overrides):
    data = {"webhook_secret": SECRET, "task": "generate_quiz", "job_id": "j1", "class_id": "c1", "created_by": "u1", "concept_ids": ["a", "b"]}
    data.update(overrides)
    return data


@pytest.mark.parametrize("secret", [None, "", "wrong", 123, SECRET + "x"])
def test_bad_secret_is_rejected_and_nothing_enqueued(secret):
    rec = Recorder()
    data = draft_body(webhook_secret=secret)
    assert rec.call(data) == {"success": False, "error": "Unauthorized webhook request"}
    assert rec.drafts == [] and rec.quizzes == []


def test_unset_server_secret_rejects_everything(monkeypatch):
    monkeypatch.setenv("MODAL_WEBHOOK_SECRET", "")
    rec = Recorder()
    assert rec.call(draft_body(webhook_secret=""))["success"] is False
    assert rec.drafts == []


def test_draft_graph_dispatch():
    rec = Recorder()
    assert rec.call(draft_body()) == {"success": True, "message": "Draft generation started", "draft_id": "d1"}
    assert rec.drafts == [("d1", "c1", "extend")]


@pytest.mark.parametrize(
    "overrides, error",
    [
        ({"draft_id": ""}, "Missing required fields: draft_id"),
        ({"class_id": None, "draft_id": 5}, "Missing required fields: draft_id, class_id"),
        ({"mode": "rewrite"}, "mode must be one of: new, extend"),
        ({"mode": None}, "mode must be one of: new, extend"),
    ],
)
def test_draft_graph_validation(overrides, error):
    rec = Recorder()
    assert rec.call(draft_body(**overrides)) == {"success": False, "error": error}
    assert rec.drafts == []


def test_generate_quiz_dispatch_dedupes_ids_and_defaults_per_concept():
    rec = Recorder()
    result = rec.call(quiz_body(concept_ids=["a", " b ", "a"]))
    assert result == {"success": True, "message": "Question generation started", "job_id": "j1"}
    assert rec.quizzes == [("j1", "c1", ["a", "b"], "u1", 4)]
    rec.call(quiz_body(per_concept=6))
    assert rec.quizzes[-1][-1] == 6


@pytest.mark.parametrize(
    "overrides, error",
    [
        ({"job_id": ""}, "Missing required fields: job_id"),
        ({"created_by": None}, "Missing required fields: created_by"),
        ({"concept_ids": "a"}, "concept_ids must be an array of strings"),
        ({"concept_ids": []}, "concept_ids must list at least one concept"),
        ({"concept_ids": ["a", ""]}, "concept_ids must be an array of non-empty strings"),
        ({"concept_ids": [f"c{i}" for i in range(41)]}, "concept_ids can list at most 40 concepts"),
        ({"per_concept": 0}, "per_concept must be an integer from 1 to 6"),
        ({"per_concept": 7}, "per_concept must be an integer from 1 to 6"),
        ({"per_concept": "4"}, "per_concept must be an integer from 1 to 6"),
        ({"per_concept": True}, "per_concept must be an integer from 1 to 6"),
    ],
)
def test_generate_quiz_validation(overrides, error):
    rec = Recorder()
    assert rec.call(quiz_body(**overrides)) == {"success": False, "error": error}
    assert rec.quizzes == []


@pytest.mark.parametrize("task", [None, "", "process_pdf", 3])
def test_unknown_task(task):
    rec = Recorder()
    assert rec.call(draft_body(task=task)) == {"success": False, "error": "task must be one of: draft_graph, generate_quiz"}
