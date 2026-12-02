# 0106: Learning studio — guided set-up, pasted assignments and marks

Date: 2026-12-01. Status: accepted. Builds on 0097 (Learning & Development) and 0103 (branded certificates).

## Decision

- **A guided set-up.** The module builder is a row of steps a manager walks through in order: Title, subject and about →
  Learning material → Assignment → Marking → Send to (then History). Each step shows whether it is done, a "Next" button
  moves on, and the builder opens on the first step that is not done (`?step=` opens a given one).
- **More about the module and each lesson.** A module has a `subject` and a `sourceNote` (where the material comes
  from). Each lesson (video, link, PDF, Word, Excel, slides, brochure, audio, …) can carry a `subject`, `chapters`
  (timestamps: seconds, title, optional note, kept in time order, up to 50), `keyNotes` (up to 30), a `comment` for
  learners and a `source`. Learners see them beside the lesson; a timestamp jumps the video there (`currentTime` for
  uploaded files; `start` for YouTube and Dailymotion, `t` for Loom, `time` for Wistia and `#t=` for others such as Vimeo).
- **Paste an assignment, no AI needed.** `parseAssignment()` in `packages/types/src/learning-assignment-paste.ts` reads
  an assignment pasted from ChatGPT or any document: numbered or blank-line-separated questions, options A)–J) or
  checkboxes, correct markers, `Answer:` lines, `Type:` and `Marks:` lines or `[5 marks]`, model answers and
  explanations. It infers the type (MCQ, multi-answer, true/false, fill in the blank, short or long answer) and checks
  each question with the same schema as a hand-written one, so the preview shows exactly what will be added and why a
  question cannot be. The builder offers our format as instructions to copy into ChatGPT. Questions are saved through
  `POST /learning/modules/:id/questions/import` (approved, source MANUAL, optionally replacing the existing ones).
- **AI is optional.** `POST /learning/modules/:id/assignment-ai` (new agent `learning_assignment`, needs `ai:use`)
  only rewrites messy text into the same format; the result still goes through the parser and the preview. When AI is
  not set up, not in the plan or fails, the builder says so and pasting keeps working.
- **Marks per question and a pass mark in marks.** `PUT /learning/modules/:id/question-marks` sets every question's
  marks at once (`all`) or one by one (`each`). A module may set `passMarks` (e.g. 40 of 50) instead of a percentage;
  `passesModule()` decides pass/fail from it when set, otherwise from `passingScore`. Publishing is blocked when the pass
  mark is above the total. Below the pass mark the learner gets another attempt (if attempts remain) and no
  certificate; at or above it they pass and get the branded certificate (0103).
- **Send to people by name.** The Send to step filters by managers or executives, shows each person's level, lists who
  is chosen, and publishes a draft module as it sends it.
- **The pass is celebrated.** The result screen plays a short staged animation (trophy, score counting up, then the
  branded certificate rising in with a foil frame), with buttons to open, download or see all certificates. It honours
  reduced motion.
- **Database:** optional fields only (`LearningModule.subject/sourceNote/passMarks`,
  `LearningLesson.subject/chapters/keyNotes/comment/source`). No migration.

## Not done

- Matching questions cannot be pasted (their pairs have no common text format); they are written in the builder.
- Scanned images inside a pasted assignment are not read; paste the text.
