# 0114: Course languages (English, Hindi, Hinglish) and lessons from any link

Date: 2026-12-02. Status: accepted. Builds on 0097 (Learning & Development), 0106 (learning studio) and 0109 (library).

## Context

Kunal asked for courses and tests that everyone can read in Hindi, English or Hinglish, switching to their own
language, with "a language convert option for all". He also asked that a pasted YouTube link fill in the lesson
(title, description, thumbnail, timestamps, captions) without typing it again, and that every kind of link work:
OneDrive, Google Drive, Dailymotion and any other. Core features must work without AI.

## Decision

- **One course, language versions.** A course has the language it is written in (`contentLanguage`: `en`, `hi` or
  `hinglish`) and optional versions in the other two, stored as `translations` on the module, each lesson and each
  question (`{ [lang]: {...} }`). No migration: the fields are optional.
- **Same ids, same answer key.** A question's version keys its options by option id and its matching pairs by pair id,
  so a learner who reads the Hindi version chooses the same option ids and is marked by the original key. Accepted
  answers for fill-in-the-blank and short questions add up across versions when an attempt starts, so "खोज" and
  "discovery" both count. Marks never differ by language.
- **Routes.** `PUT /learning/modules/:id/translations/:lang` saves one version (parts that are not the course's are
  refused with `LEARNING_TRANSLATION_UNKNOWN_PART`); `DELETE` takes it off (no password: the original and every result
  stay). `contentLanguage` is part of the module's create and update.
- **Three ways to write a version.** In the course's Languages step: (1) type it, or paste the whole test in Hindi or
  Hinglish (प्रश्न / उत्तर / व्याख्या keywords are read), which SampForce lines up with the original by order and
  option letter, with no AI; (2) "Hindi to Hinglish", a rule-based Devanagari romaniser in `@dealflow/types`, with no
  AI; (3) optionally `POST /learning/modules/:id/translate` through the configured AI provider (prompt
  `learning-translate@1.0.0`, agent `learning_assignment`), which returns keyed text for the author to check and
  never saves by itself. Without an AI provider the route answers with the usual `AI_` error and the page says the
  other two ways work.
- **The learner's switch.** The course page, the test and the result show English · हिन्दी · Hinglish when the course
  has more than one; the choice is remembered on the device (`sampforce:learning-lang`). The player, attempt and
  result views carry the versions so switching is instant. Untranslated text falls back to the original.
- **Any link fills the lesson.** `POST /learning/video/inspect` now reads, with no AI: YouTube's description,
  keywords and upload date as well as title, length, thumbnail and captions; Vimeo and Loom oEmbed descriptions;
  Dailymotion's API (description, tags, date); Google Drive and OneDrive (embedded through their preview players) and
  any other https page through Open Graph tags and its oEmbed link. Chapters come from timestamp lines in the
  description. The lesson form fills in the title, the description as the learner comment, the source and the
  chapters, all editable; a pasted link is read at once. New course can start from a link, which fills the title and
  about and adds the video as the first lesson. Pages that do not allow framing open in a new tab from the lesson
  (`embeddable: false`).

## Consequences

- The Content Security Policy allows frames from Google Drive, Google Docs, OneDrive and SharePoint, and images from
  Google Drive thumbnails. Preview images from other sites may be blocked by the policy; the lesson then shows an icon.
- Lesson documents' extracted text (PDF, Word) stays in its own language; only typed text is versioned.
- Covered by `apps/api/test/learning-languages.e2e.test.ts`, `apps/api/src/learning/translations.test.ts`,
  `packages/types/src/learning-languages.test.ts` and `apps/web/e2e/learning-languages.spec.ts`.
