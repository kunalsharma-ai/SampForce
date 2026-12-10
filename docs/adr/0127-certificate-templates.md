# ADR 0127: Certificate templates, and certificates that outlive their course

Status: accepted (2026-12-09)

## Context

Kunal reported that the certificates he had saved were no longer visible in Learning & Development, and asked for a
proper certificate system: many attractive templates he can give to managers and executives who pass a course, with
his own name, his signature, the subject line and the certificate type editable.

The regression: `GET /learning/me` only listed certificates whose assignment was still current. Since ADR 0109 a
course can be deleted (its assignments go with it, its certificates are kept) and a course can be taken off a person
(`removedAt`). In both cases the certificate stayed in the database but disappeared from the person's certificates,
their certificate count, their manager's team list (the scope check looked the assignment up) and the certificate's
own page for managers.

## Decision

1. **A certificate outlives its course.** The learner sees every certificate they hold; category and date filters
   apply where the course still exists. A certificate records the workspace it was issued in
   (`workspaceNodeId`); managers' scope uses the assignment, else that, else the person's workspace now.
2. **Templates** (`LearningCertificateTemplate`): a design plus title ("Certificate"), certificate type ("of
   Excellence"), the line above the name, the subject line above the course name, issuer, signatory and title, a
   signature, optional own colours, and an audience (everyone, managers or executives). One default per audience.
   A module may name its template (`certificateTemplateId`); otherwise the default for the person's level is used,
   else the default for everyone.
3. **Twelve designs** (Classic, Modern, Executive, Royal, Minimal, Aurora, Ribbon, Geometric, Academic, Wave,
   Prestige, Corporate) in `certificateDesign()`, still one description drawn by both the PDF and the SVG on screen.
   Four compositions: centred, side panel, left-aligned and header band. Dark designs draw the logo on a white chip
   and the signature in white.
4. **Signatures** (`LearningSignature`) are drawn on a pad or uploaded (PNG, JPEG, WebP up to 3 MB). The server turns
   them into ink-only PNGs (paper made see-through, trimmed) with sharp and refuses an image with no ink. A signature
   row never changes, so certificates keep the signature they were issued with.
5. **Certificates keep their words.** Issuing copies the template's words, signatory, signature and colours onto the
   certificate; editing a template never rewrites issued certificates. Deleting a template only archives it.
6. **Given by hand and edited.** Managers can give a certificate to anyone they manage who passed a course without
   one (`GET certificates/candidates`, `POST certificates/award`). The Super Workspace's learning administrators can
   edit an issued certificate (another template, design, words, signatory, signature, the name on it); number and
   verification code stay, the change is audited.
7. **Nothing saved is lost.** The first time templates are opened, the design saved in the learning settings becomes
   the template "Saved certificate design", default for everyone. Certificates issued before this ADR have no words
   of their own and are drawn with the standard wording, as before.

Only the Super Workspace's learning administrators (`configure`) create templates and signatures and edit
certificates; authors and managers see the templates to pick one for a course or an award.

## Consequences

- New routes under `/learning`: `certificate-templates` (list, create, update, delete, `:id/sample.pdf`),
  `signatures` (upload, image), `certificates/candidates`, `certificates/award`, `PATCH certificates/:id`.
- The signature upload route accepts JSON bodies up to 5 MB.
- The Learning settings page keeps the issuer name and brand colours and links to the templates page.
