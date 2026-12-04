import { MobileModuleAccess } from '../mobile/mobile-module.guard';
import { Controller, Get, Query } from '@nestjs/common';
import {
  briefAvailability,
  categoriesFor,
  faqsFor,
  guidesFor,
  type HelpGuide,
  type HelpReader,
  type HelpTopic,
  helpText,
  PRODUCT_BRIEFS,
  restrictedGuides,
  searchHelp,
} from '@dealflow/help';
import type { LanguageCode } from '@dealflow/types';
import { z } from 'zod';
import { Auth, type AuthContext } from '../common/auth-context';
import { requestLanguage } from '../common/request-language';
import { ZodPipe } from '../common/zod.pipe';
import { HelpContentService } from './help-content.service';

const helpQuerySchema = z.object({ q: z.string().trim().max(120).optional() });

/**
 * The Help Center for the signed-in person (ADR 0073): categories, questions and feature guides in their language,
 * already narrowed to what their plan, workspace level and role let them use. The mobile app reads this; the web app
 * applies the same rules from @dealflow/help with the session it already has.
 */
@MobileModuleAccess('help')
@Controller('help')
export class HelpController {
  constructor(private readonly content: HelpContentService) {}

  @Get()
  async help(@Auth() auth: AuthContext, @Query(new ZodPipe(helpQuerySchema)) query: z.output<typeof helpQuerySchema>) {
    const reader: HelpReader = await this.content.reader(auth);
    const language = requestLanguage();
    // The Console's own articles, topics and edits of built-in help come with it; built-in help it hid is left out.
    const content = await this.content.content(auth);
    const hidden = new Set([...content.hidden, ...content.articles.map((a) => a.builtinKey).filter(Boolean)]);
    // With help switched off by the Console only support remains: raising and following queries.
    const on = content.settings.helpEnabled;
    const faqs = on ? faqsFor(reader).filter((f) => !hidden.has(`faq:${f.id}`)) : [];
    const guides = on ? guidesFor(reader).filter((g) => !hidden.has(`guide:${g.id}`)) : [];
    const restricted = on && content.settings.explainRestricted ? restrictedGuides(reader) : [];
    // Explore SampForce: a part the plan leaves out is only shown when the Super Workspace explains such features.
    const briefs = on
      ? PRODUCT_BRIEFS.filter((b) => !hidden.has(`feature:${b.id}`)).map((b) => ({ brief: b, availability: briefAvailability(b, reader) })).filter((x) => x.availability !== 'not-included' || content.settings.explainRestricted)
      : [];
    const text = (t: HelpTopic) => ({ title: t.title, what: helpText(t.what, language), how: helpText(t.how, language), where: helpText(t.where, language) });
    return {
      language,
      level: reader.level,
      categories: categoriesFor(reader, faqs, guides).map((c) => ({ id: c.id, icon: c.icon, tone: c.tone, title: helpText(c.title, language), description: helpText(c.description, language) })),
      faqs: faqs.map((q) => ({ id: q.id, category: q.category, question: helpText(q.q, language), answer: helpText(q.a, language), guide: q.guide ?? null })),
      guides: guides.map((g: HelpGuide) => ({ id: g.id, category: g.category, href: g.href ?? null, ...text(g.topic), sections: g.sections.map((s) => ({ id: s.id, ...text(s.topic) })) })),
      briefs: briefs.map(({ brief: b, availability }) => ({
        id: b.id,
        kind: b.kind,
        category: b.category,
        icon: b.icon,
        tone: b.tone,
        title: helpText(b.title, language),
        tagline: helpText(b.tagline, language),
        summary: helpText(b.summary, language),
        highlights: b.highlights.map((h) => helpText(h, language)),
        features: b.features,
        guides: b.guides,
        availability,
      })),
      content,
      settings: content.settings,
      /** Pages the reader cannot use, and why: their plan (ask the Super Workspace), their role or their level. */
      restricted: restricted.map((r) => ({ id: r.guide.id, title: r.guide.topic.title, category: r.guide.category, reason: r.reason, feature: r.feature ?? null, permission: r.permission ?? null })),
      results: query.q ? searchHelp(query.q, language as LanguageCode, { faqs, guides }).map((h) => ({ kind: h.kind, id: h.kind === 'faq' ? h.faq.id : h.guide.id })) : null,
    };
  }
}
