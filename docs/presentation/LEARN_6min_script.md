# LEARN: 6-minute presentation script

**Total: 6:00 · Present from:** [`LEARN_final_presentation.pptx`](LEARN_final_presentation.pptx). It has 9 slides, and its speaker notes hold each speaker’s name, timing and talking points. [`LEARN_6min_deck.md`](LEARN_6min_deck.md) is the same talk as a Marp markdown backup. **Numbers:** [`BENCHMARKS_2026-12-02.md`](BENCHMARKS_2026-12-02.md)

| Time | Slide | Speaker |
|---|---|---|
| 0:00–0:40 | 1 Title · 2 The problem | **Joao** |
| 0:40–1:25 | 3 How LEARN works | **Eshan** |
| 1:25–3:55 | 4 Live demo (2:30) | **Eshan** drives and narrates |
| 3:55–5:30 | 5 Benchmark: grounded answers (0:40) · 6 Benchmark: the learner model (0:55) | **Joao** |
| 5:30–6:00 | 7 Takeaways · 8 Thank you / questions | **Eshan** |
| Q&A only | 9 Appendix: benchmark setup | Joao takes evaluation questions, Eshan takes system ones |

Each speaker talks for about three minutes. Joao covers the problem and the evaluation, the parts Joao built: retrieval, the critic and the trajectory evaluation. Eshan covers the system and the demo of the authoring, quiz and Tutor pages, the parts Eshan built. To swap roles, swap the names in the table and in the deck notes.

---

## Before the talk (T−30 min)

- [ ] **Gemini spend cap raised** at https://ai.studio/spend. The project is over its monthly cap as of Dec 3 (the benchmark runs hit it). If the deployed app uses the same key, the tutor, quiz explanations and Ask AI fail until you raise it. Send one tutor message on the deployed app to confirm.
- [ ] Two browser windows, both logged in to the deployed app: **instructor** (class owner) and **student** (a separate member account). Use different browser profiles so the sessions don't collide.
- [ ] Class “Deep Learning” has a **published** concept graph and **approved** questions, each with per-option explanations. Run migration `10_QUIZ_FEEDBACK.sql` and click **Add wrong-answer explanations** beforehand.
- [ ] On the student account, click **Reset progress** so the map starts at “Not started”.
- [ ] Pick the demo question in advance and know **which wrong option** you will click. Use a misconception-tagged one, e.g. a dropout question where the wrong option says dropout stays on at inference.
- [ ] Open an **AI draft** in the editor in advance. A live draft runs in Modal and takes minutes, so don't start one on stage.
- [ ] **Backup:** record a 2:30 screen capture of the demo path the night before. If Wi-Fi or the model API fails, play it and keep narrating the same lines.
- [ ] Zoom the browser to 125–150% so the back row can read it.

---

## Slide 1: Title (Joao, 0:00–0:10)

> Hi, we’re Joao and Eshan. This is **LEARN**, a course tutor that keeps a model of what each student knows over the course’s prerequisite graph, and uses it to decide what to teach next. In six minutes: the idea, a live demo, and our benchmark results.

## Slide 2: The problem (Joao, 0:10–0:40)

> Most course chatbots answer the question that was typed, not the student who typed it. Three problems.
> **They cite nothing**: fluent answers, but you can’t check them against the lecture.
> **They do graded work**: ask for homework 2, problem 3, and you get a full solution.
> **They forget the learner**: a student stuck on backprop is often really missing the chain rule, and a chat history never makes that explicit.
> LEARN keeps an explicit model of what each student knows, grounds every answer in the course slides, and declines graded work. Eshan will show how.

**Handoff:** “Eshan will show how.”

## Slide 3: How LEARN works (Eshan, 0:40–1:25)

> The core idea: every student has a **learner state over the course’s prerequisite graph**. For CMPE 258 that’s 31 concepts, 50 prerequisite edges and 11 known misconceptions.
> Each turn runs the same six-step loop. We diagnose the message, update a mastery probability per concept with Bayesian Knowledge Tracing, and then **step 3 decides the move**. If a misconception is active, refute it. If the student is struggling, probe the prerequisite that tells us the most. If they’ve got it, advance.
> Then we retrieve from the slides, answer with citations, and a critic checks every claim against what it cites.
> Quizzes feed the same state, and instructors can edit the graph, or have AI draft it from their lecture PDFs. Let me show you.

## Slide 4: Live demo (Eshan, 1:25–3:55)

Leave slide 4 up while switching to the browser. Stick to the times below. If you fall behind, drop step 2 first.

| Time | Window | Click | Say |
|---|---|---|---|
| 1:25–1:50 | Instructor | Class page → **Concept graph** → click a concept (e.g. *Backpropagation*) | “This is the course graph. Each concept has prerequisites, keywords and misconceptions, each with a probe question. An instructor can draft it **from their own lecture PDFs**: every concept comes with its source pages, and nothing goes live until they review and publish it.” |
| 1:50–2:15 | Instructor | **Questions** tab → open an approved question | “Questions are AI-drafted from the slides and **approved by the instructor**. Every wrong option carries its own explanation, and options are tagged with the misconception they reveal. Older questions get explanations with one click: **Add wrong-answer explanations**.” |
| 2:15–2:35 | Student | Class → **Tutor** | “Now the student. The top shows **your progress** and what to do next. On the right is the **learning path**: needs attention, up next, in progress, mastered. Click a concept to see what it builds on and what it unlocks.” |
| 2:35–3:10 | Student | **Quiz me** → answer Q1 correctly → **Next question** → pick the planned **wrong** option → **Submit** | “Questions are picked by expected information gain about what I know. A correct answer moves mastery up. Now a wrong one: instead of just ‘incorrect’, it explains **why my answer is wrong**, shows the right one, and names the misconception.” |
| 3:10–3:45 | Student | **Discuss with tutor** → the message is pre-filled → **Enter** → open **Why this response** | “One click opens the tutor with my confusion already written out, and the quiz pauses. The answer cites the lecture pages, [1] and [2]. Under ‘Why this response’ you can see the policy chose to refute the misconception, and the map updates.” |
| 3:45–3:55 | Student | Point at the **Back to quiz** banner | “I can go back to the quiz where I left off. That’s the loop: evidence in, a better next step out. Joao, how well does it work?” |

**Handoff:** “Joao, how well does it work?”

**If the live demo breaks:** say “Let me switch to the recording”, play the backup video, and keep narrating the same lines. Don't debug on stage.

## Slide 5: Benchmark, grounded answers (Joao, 3:55–4:35)

Point at the bars as you go.

> First benchmark: does LEARN answer correctly from the slides? We generated **45 questions from the actual lecture pages**, across 14 lectures, from MLPs to CNNs and transformers, plus out-of-scope and homework requests.
> With no retrieval, the model is right **47%** of the time. Retrieval from the slides takes that to **97%**, and hybrid search to **99%**. All **44** out-of-scope and graded-work requests were declined.
> The critic first refused **39 of 45** correct answers. It needs a citation on every claim, but our answers cite about once per paragraph, and the checker model dropped markers too, so most claims looked uncited.
> We now attach citations in code, from each sentence or its paragraph. Re-run: **0 of 45** refused and **0.99** correct, the same as without the critic.

## Slide 6: Benchmark, the learner model (Joao, 4:35–5:30)

> Second: the learner model. We ran **13 simulated students** through 10 tutor turns each; those are the dots. **11** hide a missing prerequisite, a “gap”. The other 2 only hold a misconception, so they have no gap to find, and the chart counts out of 11.
> The chart asks one question: did the tutor ask about that missing prerequisite? With no memory, the full chat history or a summary, it did for at most **2 of 11**. With LEARN’s learner state, **7 of 11**. The state tracks how well the student knows every concept in the prerequisite graph, so when they’re stuck it asks about the weakest prerequisite instead of re-explaining the topic.
> But found isn’t taught: nobody remediated the gap yet. When the student says “I don’t know”, the diagnoser records no evidence, so the gap is never confirmed and the tutor asks again. That’s the next fix.
> Quizzes use the same state: with **500 simulated students**, after four short quizzes LEARN’s “ready to learn” suggestion is right **67%** of the time, against **37%** at random and **34%** in course order. Eshan, to wrap up.

**What the slide is for:** the learner state, not the conversation, is what lets the tutor find the root cause. The strip at the top answers “why 11?” before anyone asks.

**Handoff:** “Eshan, to wrap up.”

## Slide 7: Takeaways and thanks (Eshan, 5:30–6:00)

> To sum up. Grounding in the slides is the big lever: **47 to 97 percent** correct, and every refusal was right. The structured state is what finds the missing prerequisite, and it makes quizzes pick what to learn next **twice as well as random**.
> Three things broke, and for each we know the cause. The critic lost citations; we now attach them in code, and the critic run went from **0.13 to 0.99** correct. The other two, “I don’t know” isn’t counted as evidence and a misconception can block the gap search, get fixed and re-run before the paper on **December 15**. Thank you, we’re happy to take questions.

Leave the slide up during questions. The appendix slide after it has the setup details.

## If you run long

- **Demo:** drop the question-bank step (1:50–2:15) and say one line about it while on the editor.
- **Slide 6:** say the quiz sentence and the “7 of 11, but 0 remediated” sentence. Skip the false alarms.
- **Never cut** the wrong-answer and Discuss with tutor steps. They are the demo’s point.

## Likely questions

| Question | Who | Answer |
|---|---|---|
| Are the benchmark questions hand-written? | Joao | No. Gemini 2.5 Pro wrote 45 of them, each from one real lecture page, and we spot-checked them. The judge is a different model (2.5 Flash). Our 10 hand-written questions showed the same pattern on Nov 28: 0.29 → 0.93 with retrieval. |
| Is dense vs. hybrid significant? | Joao | No. 0.97 vs 0.99 on 45 questions; they differ on 3 items. Recall@5 is 1.00 vs 0.96, and it’s optimistic, because the gold pages were found by retrieval. |
| Didn’t the critic refuse most answers? | Joao | On the first run, yes: 39 of 45. We re-ran A3 on Dec 3 with citations attached in code: 0 of 45 refused, 0.99 correct, and all 56 items ran. In 3 of them the critic’s JSON didn’t parse (LaTeX backslashes), so those answers went through unchecked. |
| Isn’t the quiz simulation circular? | Joao | Partly. It tests the question selection and the state update, not real learning. The answer noise differs from the model’s own (25% guessing vs. its 20%), and the students’ knowledge follows the graph. Real students are future work. |
| Why does summary memory have the best next-action accuracy? | Joao | 0.50 vs 0.45 for the state, and the confidence intervals overlap, so there’s no clear winner on that metric. The state wins where the claim is: it probes the planted gap 7 of 11 times vs 1 of 11, with 1 false alarm vs 9. |
| Why does the tutor never remediate? | Joao | Our scripted students answer probes with “I’m not sure”, and the diagnoser treats that as no evidence. The gap’s mastery never drops, so the policy keeps probing. Fix: count “I don’t know” to a probe as a wrong answer. |
| What exactly was the critic bug? | Eshan | The checker model had to list each claim’s [n] markers, and for 174 of 190 claims it returned none, mostly because answers cite once per paragraph. Code then marked those claims unsupported, even the 51 it judged supported. Now code splits the answer into sentences and gives each its own [n], or its paragraph’s; the model only judges support. 173 of 195 claims now carry a citation. |
| Where does the graph come from? | Eshan | We hand-authored it for CMPE 258. Instructors can now edit it in the app, or have it drafted from their PDFs; nothing goes live until they publish it. |
| Is student data private? | Eshan | Supabase row-level security: students can’t read answer keys, drafts or other students’ states, and instructors only see their own class. |
| Latency and cost? | Eshan | Median 1.0 s without retrieval, 1.5 s with it; the critic adds a median 1.6 s (one more model call), on Gemini 2.5 Flash-Lite. |

## Numbers cheat sheet

- **Graph:** 31 concepts · 50 prerequisite edges · 11 misconceptions.
- **Grounded answers** (45 generated in-scope questions from 14 lectures, plus 11 refusal items):
    - correct 0.47 (A0) · 0.97 (A1) · 0.99 (A2) · 0.99 (A3 with the fixed critic, 0/45 refused; 0.13 and 39/45 refused before the fix);
    - refusals 44/44;
    - A2 answers with citation markers: 45/45;
    - A3 critic before the fix: 174 of 190 claims came back uncited, and 16/16 that kept a citation were supported. After: 173 of 195 cited, 38 answers accepted, 7 trimmed (all still correct);
    - median latency 1.0 / 1.5 / 1.5 s; the critic adds 1.6 s.
- **Quiz simulation** (500 students; numbers are LEARN / course order / random):
    - **After 20 answers:** ready-to-learn suggestion 67% / 34% / 37%, Brier 0.121 / 0.131 / 0.157, accuracy 88% / 85% / 79%.
    - **Before any answers:** 34% / 78% / 0.180.
- **Tutor chat** (13 personas, 10 turns; numbers are no memory / raw history / summary / LEARN state):
    - planted gap probed 2/11 · 1/11 · 1/11 · 7/11;
    - remediated 0/11 in every condition;
    - false misconception alarms 1 · 5 · 9 · 1;
    - next-action accuracy 0.38 · 0.35 · 0.50 · 0.45;
    - LEARN state calibration: Brier 0.13, AUC 0.88.
- **Nov 28 pilot** (10 hand-written questions): 0.29 → 0.93 with retrieval.
