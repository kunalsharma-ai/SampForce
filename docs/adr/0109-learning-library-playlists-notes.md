# 0109: Learning library, playlists, course progress, feedback and notes downloads

Date: 2026-12-02. Status: accepted. Builds on 0097 (Learning & Development) and 0106 (learning studio).

## Context

Courses a workspace had made did not show on its own Learning page, a published course could not be deleted, only the
Super Workspace and managers could make courses, and there was no way to see at a glance who attempted a course, with
what marks and how many attempts. Learners could write notes but not download them or rate a course. Several screens
cut off text (step labels, selects, course titles) and dialogs had no padding and ran off the screen.

## Decision

- **A course library for everyone.** `GET /learning/library` returns every course the caller can see: the courses
  they manage (drafts too, for the workspace that made them), every published course open to everyone, and every
  course sent to them. Each card says who made it, its rating, the caller's own progress and, for people who manage
  it, how many were given it, attempted it and passed. It is the first tab of the Learning page; My learning,
  Playlists and the achievement dashboard follow.
- **Open means the whole organisation.** A course with visibility `OPEN` is offered to every workspace, not only those
  below its owner, and new courses start as `OPEN`. `ASSIGNED` courses stay hidden from people they were not sent to.
  Managers can send any published course to their own people (`manageableModules` includes published courses).
- **Course creators.** The Super Workspace names other workspaces that may create courses, such as HR, in Learning
  settings (`creatorWorkspaceIds`). A creator builds, publishes and sends courses to anyone in the organisation and
  sees how people do on its own courses. It cannot change other workspaces' courses or the settings.
- **Delete any course.** `DELETE /learning/modules/:id` deletes a course whatever its status, and
  `POST /learning/modules/bulk-delete` deletes many at once; both need the password. Courses the caller cannot change
  are skipped and counted. Deleting removes lessons, questions, attempts, assignments, notes, feedback, files not used
  by another course and the course's place in playlists. Certificates already issued are kept and still verify.
- **Playlists.** `POST/PATCH/DELETE /learning/playlists` keep courses in an order with a name, description and colour.
  `POST /learning/playlists/:id/assign` sends every published course of the playlist to the people picked, through
  the same assign path as single courses, and says which courses were skipped because they are not published.
- **Course progress.** `GET /learning/modules/:id/progress` (managers and the course's makers) gives a summary for a
  stacked status bar (passed, failed, awaiting marking, in progress, not started, attempted, overdue) and a row per
  person: status, progress, attempts used of allowed, best marks of the total, best and last score, time spent, notes
  and feedback. It is the Progress step of the course page.
- **Feedback.** `PUT /learning/modules/:id/feedback` saves one rating (1 to 5) and comment per learner per course; the
  first one notifies the course's responsible manager (or its maker).
- **Notes downloads.** `GET /learning/modules/:id/notes/export?format=docx|txt|pdf` returns the learner's notes as a
  Word document (built with JSZip, right-to-left paragraphs for Arabic), a text file or a PDF (Inter, Arabic through
  the shaping writer of 0054). A manager and the Super Workspace can read and download the notes of people in their
  scope (`?userId=`). The notes box sits under the lesson and keeps the moment in an uploaded video or audio.
- **The dashboard.** `GET /learning/dashboard` lists what is assigned to me and still to do, and what I sent to others
  with how far they got; the home dashboard shows it when the Learning feature is on.

## Consequences

- No migration: the new collections (`learning_playlists`, `learning_feedback`) and the settings field are optional.
- Layout rules for these pages: no `truncate` on labels people must read, step bars wrap, paired fields stack in
  narrow cards, and Learning dialogs set their own padding and start near the top so they never run off the screen.
- Covered by `apps/api/test/learning-library.e2e.test.ts` and `apps/web/e2e/learning-library.spec.ts`.
