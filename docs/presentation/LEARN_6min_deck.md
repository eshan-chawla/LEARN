---
# Render (HTML must be on for the layout blocks):
#   npx @marp-team/marp-cli --html docs/presentation/LEARN_6min_deck.md --pptx   (or --pdf)
#   VS Code: Marp for VS Code extension, setting markdown.marp.enableHtml = true
marp: true
theme: default
paginate: true
size: 16:9
title: "LEARN: 6-minute final presentation"
style: |
  section { font-family: Inter, "Helvetica Neue", Arial, sans-serif; font-size: 28px; color: #13203A; background: #F7F6F2; padding: 56px 72px; }
  h1, h2 { font-family: "Space Grotesk", Inter, Arial, sans-serif; color: #13203A; }
  h2 { font-size: 46px; margin-bottom: 18px; }
  strong { color: #2457B8; }
  section.dark { background: #13203A; color: #F7F6F2; }
  section.dark h1, section.dark h2 { color: #F7F6F2; }
  section.dark strong { color: #F2B24C; }
  section.accent { background: #F2B24C; }
  section.accent strong { color: #13203A; }
  .eyebrow { font-size: 20px; letter-spacing: 3px; text-transform: uppercase; color: #2457B8; font-weight: 600; }
  section.dark .eyebrow, section.accent .eyebrow { color: inherit; opacity: .85; }
  .big { font-family: "Space Grotesk", Inter, Arial, sans-serif; font-size: 64px; font-weight: 700; color: #2457B8; line-height: 1; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; }
  .cols3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 28px; }
  .card { background: #FFFFFF; border: 2px solid #D6D3C9; border-radius: 16px; padding: 22px 26px; }
  .small { font-size: 20px; color: #44506A; }
  table { font-size: 24px; }
  pre, code { font-size: 22px; }
---

<!-- _class: dark -->
<!-- _paginate: false -->

<div class="eyebrow">CMPE 258 · Final presentation</div>

# LEARN

## A course tutor that knows what each student knows, and what they should learn next

Eshan Chawla · Joao Lucas Veras
<span class="small" style="color:#C9D3E6">San José State University · December 2026</span>

<!--
JOAO (0:00–0:10)
Hi, we’re Joao and Eshan. This is LEARN, a course tutor that keeps a model of what each student knows over the course’s prerequisite graph, and uses it to decide what to teach next. In six minutes: the idea, a live demo, and our benchmark results.
-->

---

<div class="eyebrow">The problem</div>

## Course chatbots answer the question, not the student

<div class="cols3">
<div class="card">

### They cite nothing
Fluent answers with no link back to the lecture, so nobody can check them.

</div>
<div class="card">

### They do graded work
“Solve problem 3 of homework 2” gets a complete, ready-to-submit solution.

</div>
<div class="card">

### They forget the learner
A student stuck on backprop may really be missing the chain rule. The chat never tracks that.

</div>
</div>

**LEARN keeps a model of what each student knows, cites the course slides, and declines graded work.**

<!--
JOAO (0:10–0:40)
Most course chatbots answer the question that was typed, not the student who typed it. Three problems. They cite nothing, so you can’t check an answer against the lecture. They do graded work: ask for homework 2, problem 3, and you get a full solution. And they forget the learner: a student stuck on backprop is often really missing the chain rule, and a chat history never makes that explicit. LEARN keeps an explicit model of what each student knows, grounds every answer in the course slides, and declines graded work. Eshan will show how.
-->

---

<div class="eyebrow">How LEARN works</div>

## A learner state over the course graph drives every turn

<div class="cols" style="grid-template-columns: 300px 1fr;">
<div>

<div class="big">31</div>concepts in the CMPE 258 graph

<div class="big">50</div>prerequisite edges

<div class="big">11</div>misconceptions, each with a probe question

</div>
<div>

| Step | What happens |
|---|---|
| 1 Diagnose | Which concept, right or wrong, which misconception |
| 2 Update | Mastery per concept, Bayesian Knowledge Tracing |
| **3 Decide** | **Refute a misconception, probe a missing prerequisite, or advance** |
| 4 Retrieve | Hybrid search (dense + BM25) over the lecture slides |
| 5 Answer | Hint, probe or explanation, with [n] citations |
| 6 Check | A critic verifies each claim against its citation |

</div>
</div>

<span class="small">Quiz answers update the same state. Instructors edit the graph, or have AI draft it from their lecture PDFs.</span>

<!--
ESHAN (0:40–1:25)
The core idea: every student has a learner state over the course’s prerequisite graph. For CMPE 258 that’s 31 concepts, 50 prerequisite edges and 11 known misconceptions. Each turn runs the same six-step loop. We diagnose the message, update a mastery probability per concept with Bayesian Knowledge Tracing, and then step 3 decides the move. If a misconception is active, refute it. If the student is struggling, probe the prerequisite that tells us the most. If they’ve got it, advance. Then we retrieve from the slides, answer with citations, and a critic checks every claim against what it cites. Quizzes feed the same state, and instructors can edit the graph, or have AI draft it from their lecture PDFs. Let me show you.
-->

---

<!-- _class: accent -->

<div class="eyebrow">Live demo · 2½ minutes</div>

## From lecture slides to “here’s what to learn next”

<div class="cols">
<div>

### Instructor
1. Concept graph drafted from the lecture PDFs, then reviewed
2. Question bank: AI-drafted, instructor-approved, an explanation for every wrong answer

</div>
<div>

### Student
3. Tutor page: progress and a learning path
4. Quiz: a wrong answer explains itself
5. “Discuss with tutor”: a cited answer; the mastery map updates

</div>
</div>

<!--
ESHAN (1:25–3:55), live demo. Leave this slide up while switching to the browser. The click path, what to say at each step, and the fallback are in LEARN_6min_script.md.
-->

---

<div class="eyebrow">Benchmark 1 · grounded answers</div>

## Retrieval doubles correctness; the critic now keeps it

<div class="cols" style="grid-template-columns: 1.1fr 1fr;">
<div>

**Correct answers, 45 lecture questions** (LLM judge vs. gold)

```text
A0  no retrieval   █████████░░░░░░░░░░░  0.47
A1  + dense        ███████████████████░  0.97
A2  + hybrid       ████████████████████  0.99
A3  + critic       ████████████████████  0.99  (0/45 refused)
```

<span class="small">Median latency 1.0 s → 1.5 s → 1.5 s; the critic adds 1.6 s</span>

</div>
<div>

**44 / 44** out-of-scope and graded-work requests declined

**45 / 45** answers cite the slides with [n] (A2)

**Critic, fixed:** it first refused 39 of 45, because answers cite about once per paragraph and the checker model had to copy each claim’s [n]. Citations are now attached in code (a sentence’s own [n], else its paragraph’s): **0 / 45** refused, **173 / 195** claims cited (was 16 / 190).

</div>
</div>

<span class="small">45 questions generated from real lecture pages across 14 lectures (MLPs → CNNs, RNNs, transformers) + 11 refusal items. Tutor gemini-2.5-flash-lite, judge gemini-2.5-flash. A3 re-run on Dec 3 with the citation fix, all 56 items.</span>

<!--
JOAO (3:55–4:35)
First benchmark: does LEARN answer correctly from the slides? We generated 45 questions from the actual lecture pages, across 14 lectures, from MLPs to CNNs and transformers, plus out-of-scope and homework requests. With no retrieval, the model is right 47% of the time. Retrieval from the slides takes that to 97%, and hybrid search to 99%. All 44 out-of-scope and graded-work requests were declined. The critic first refused 39 of 45 correct answers: it needs a citation on every claim, but our answers cite about once per paragraph, and the checker model dropped markers too. We now attach citations in code, from each sentence or its paragraph. Re-run: 0 of 45 refused and 0.99 correct, the same as without the critic, and the 7 answers it trimmed stayed correct.
-->

---

<div class="eyebrow">Benchmark 2 · the learner model</div>

## The state finds the gap; quizzes find what’s next

<div class="cols">
<div>

**Quiz simulation** · after 4 five-question quizzes

| | **LEARN** | Course order | Random |
|---|---|---|---|
| “Ready to learn” right | **67%** | 34% | 37% |
| Estimate error (Brier) | **0.121** | 0.131 | 0.157 |

<span class="small">500 simulated students, knowledge consistent with the graph; 25% guessing, 10% slips; production code, no LLM.</span>

</div>
<div>

**Tutor chat** · 13 simulated students, 10 turns; 11 hide a missing prerequisite, 2 only a misconception

| | No memory | Raw history | Summary | **LEARN state** |
|---|---|---|---|---|
| Probed the planted gap | 2/11 | 1/11 | 1/11 | **7/11** |
| Remediated it | 0/11 | 0/11 | 0/11 | 0/11 |
| False misconception alarms | 1 | 5 | 9 | **1** |

<span class="small">LEARN state calibration: Brier 0.13, AUC 0.88. Next-action accuracy 0.35–0.50, no clear winner.</span>

</div>
</div>

**Why 0 remediated:** an “I don’t know” to a probe is not recorded as evidence, so the gap is found but never confirmed.

<!--
JOAO (4:35–5:30)
Second: the learner model. In a quiz simulation with 500 students whose knowledge follows the prerequisite graph, LEARN picks questions by expected information gain. After four short quizzes, its “ready to learn” suggestion is right 67% of the time, against 34% in course order and 37% at random, with the lowest estimate error.
In tutor chat, with 13 simulated students who each hide a missing prerequisite or a misconception, the structured state is what finds the gap: it probed the planted prerequisite for 7 of 11 students, against at most 2 for chat history or summaries, with the fewest false alarms. But nobody remediated it. When the student says “I don’t know”, the diagnoser records no evidence, so the gap is never confirmed and the tutor asks again. That’s a clear fix. Eshan, to wrap up.
-->

---

<!-- _class: dark -->

<div class="eyebrow">Takeaways</div>

## What worked, what broke, what’s next

<div class="cols3">
<div>

### Worked
Grounding in the slides: **0.47 → 0.97** correct
Refusals: **44 / 44**
The state finds the gap: **7/11** vs ≤ 2/11
Adaptive quizzes: **67%** vs 37% random

</div>
<div>

### Broke
The critic lost citations, then refused (fixed: 0.13 → 0.99)
“I don’t know” isn’t evidence, so gaps are never remediated
A held misconception blocks the gap search

</div>
<div>

### Next, by Dec 15
Done: citations attributed in code, A3 re-run
Count “I don’t know” to a probe as a wrong answer; re-run trajectories
Hand-check the generated questions; paper and video

</div>
</div>

## Thank you · Questions?

<span class="small" style="color:#C9D3E6">github.com/eshan-chawla/LEARN</span>

<!--
ESHAN (5:30–6:00)
To sum up. Grounding in the slides is the big lever: 47 to 97 percent correct, and every refusal was right. The structured state is what finds the missing prerequisite, and it makes quizzes pick what to learn next twice as well as random. Three things broke, and for each we know the cause. The critic lost citations; we now attach them in code, and the critic run went from 0.13 to 0.99 correct. The other two, “I don’t know” isn’t counted as evidence and a misconception can block the gap search, get fixed and re-run before the paper on December 15. Thank you, we’re happy to take questions.
-->

---

<div class="eyebrow">Appendix · for questions</div>

## Benchmark setup

| | Grounded answers (A0–A3) | Quiz simulation | Tutor trajectories (M0–M2) |
|---|---|---|---|
| Data | 45 generated in-scope + 6 out-of-scope + 5 integrity | 500 simulated students, 93 items | 13 personas (2 hand-written, 11 synthetic) |
| How | Gemini 2.5 Pro writes a question + gold answer from one lecture page (pooled dense + hybrid top 5) | Prerequisite-closed hidden knowledge; guess 0.25, slip 0.1 | Scripted student with a planted gap and/or misconception; no retrieval |
| Models | Tutor 2.5 Flash-Lite, judge 2.5 Flash | None (offline) | Tutor 2.5 Flash-Lite |
| Caveats | Questions spot-checked only; Recall@5 optimistic (A1 1.00, A2 0.96); 3 of 56 A3 critic checks unparsed (answer kept) | Simulation, not real students | Scripted students; 6 of 520 turns excluded (timeouts, spend cap) |

<span class="small">Full numbers: docs/presentation/BENCHMARKS_2026-12-02.md · Nov 28 pilot on 10 hand-written items: 0.29 → 0.93 with retrieval, the same pattern.</span>
