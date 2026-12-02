'use client';

import { CONTENT_LANGUAGE_LABEL, type AttemptView, type ContentLanguage, inLanguage, type PlayerView } from '@dealflow/types';
import { cn } from '@dealflow/ui';
import { Languages } from 'lucide-react';
import { useT } from '@/lib/i18n';

/*
 * The learner's language switch (ADR 0114): English, हिन्दी or Hinglish, shown when the course has more than one.
 * Switching changes only the words; the questions, their ids and the answers chosen stay as they are.
 */

export function LanguageSwitch({ languages, value, onChange, tone = 'plain', className }: { languages: ContentLanguage[]; value: ContentLanguage; onChange: (l: ContentLanguage) => void; tone?: 'plain' | 'hero'; className?: string }) {
  const t = useT();
  if (languages.length < 2) return null;
  return (
    <div role="radiogroup" aria-label={t('Course language')} className={cn('inline-flex flex-wrap items-center gap-1 rounded-full p-1', tone === 'hero' ? 'bg-white/15' : 'border bg-surface', className)} data-language-switch>
      <Languages className={cn('mx-1 size-4', tone === 'hero' ? 'text-white/80' : 'text-muted-foreground')} aria-hidden />
      {languages.map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={value === l}
          lang={l === 'hi' ? 'hi' : l === 'hinglish' ? 'hi-Latn' : 'en'}
          onClick={() => onChange(l)}
          className={cn(
            'rounded-full px-3 py-1 text-sm font-medium transition-colors',
            value === l ? (tone === 'hero' ? 'bg-white text-teal-800' : 'bg-violet-600 text-white') : tone === 'hero' ? 'text-white hover:bg-white/20' : 'hover:bg-muted',
          )}
          data-language={l}
        >
          {CONTENT_LANGUAGE_LABEL[l]}
        </button>
      ))}
    </div>
  );
}

/** The player's course and lessons in the chosen language; anything not translated stays the original. */
export function playerIn(p: PlayerView, lang: ContentLanguage): PlayerView {
  if (lang === p.module.contentLanguage) return p;
  const mt = p.module.translations[lang];
  return {
    ...p,
    module: mt
      ? {
          ...p.module,
          title: inLanguage(p.module.title, mt.title),
          description: inLanguage(p.module.description, mt.description),
          subject: inLanguage(p.module.subject, mt.subject),
          instructions: inLanguage(p.module.instructions, mt.instructions),
          objectives: mt.objectives?.length ? mt.objectives : p.module.objectives,
          keyPoints: mt.keyPoints?.length ? mt.keyPoints : p.module.keyPoints,
        }
      : p.module,
    lessons: p.lessons.map((l) => {
      const lt = l.translations[lang];
      if (!lt) return l;
      return { ...l, title: inLanguage(l.title, lt.title), body: inLanguage(l.body, lt.body), comment: inLanguage(l.comment, lt.comment), keyNotes: lt.keyNotes?.length ? lt.keyNotes : l.keyNotes };
    }),
  };
}

/** The attempt's questions and results in the chosen language. Ids, answers and marks do not change. */
export function attemptIn(a: AttemptView, lang: ContentLanguage): AttemptView {
  if (lang === a.contentLanguage) return a;
  return {
    ...a,
    questions: a.questions.map((q) => {
      const v = q.translations[lang];
      return v ? { ...q, ...v } : q;
    }),
    results: a.results?.map((r) => {
      const v = r.translations[lang];
      return v ? { ...r, correctAnswer: v.correctAnswer ?? r.correctAnswer, explanation: v.explanation ?? r.explanation } : r;
    }) ?? null,
  };
}
