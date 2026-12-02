import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UnprocessableEntityException } from '@nestjs/common';
import { type AssignmentAiInput, assignmentAiSchema, CONTENT_LANGUAGE_LABEL, type CourseTranslationInput, type TranslateRequestInput, translateRequestSchema, z } from '@dealflow/types';
import { Auth, type AuthContext, RequireFeature, RequirePermissions } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { BadRequestException } from '@nestjs/common';
import { assertCanEdit, learningCaller, moduleForManager } from '../learning/access';
import { LearningModulesService } from '../learning/modules.service';
import { type TranslationItem, versionFromItems } from '../learning/translations';
import { AgentOutputError, AgentsService } from './agents.service';
import { untrusted } from './redact';

const outputSchema = z.object({ text: z.string().trim().min(1).max(60_000) });
const translateOutput = z.object({ items: z.array(z.object({ key: z.string().max(200), text: z.string().max(20_000) })).max(2000) });

/** Characters of course text sent in one request, so each answer fits. */
const CHUNK_CHARS = 2500;

function chunks(items: TranslationItem[]): TranslationItem[][] {
  const out: TranslationItem[][] = [];
  let cur: TranslationItem[] = [];
  let size = 0;
  for (const it of items) {
    if (cur.length && size + it.text.length > CHUNK_CHARS) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(it);
    size += it.text.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * The optional AI tidy-up of a pasted assignment (ADR 0106). It only rewrites the text into the question format; the
 * manager still sees SampForce's preview and adds the questions. Pasting works without it.
 */
@Controller('learning/modules/:id')
@RequireFeature('learning')
export class LearningAssignmentController {
  constructor(
    private readonly agents: AgentsService,
    private readonly prisma: PrismaService,
    private readonly modules: LearningModulesService,
  ) {}

  /**
   * The optional AI translation of a course (ADR 0114). It returns the course in the other language for the author to
   * check and save; nothing is saved here. Pasting each language by hand, and Hindi to Hinglish, work without it.
   */
  @Post('translate')
  @HttpCode(200)
  @RequirePermissions('ai:use')
  async translate(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(translateRequestSchema)) body: TranslateRequestInput): Promise<{ translation: CourseTranslationInput; translated: number; total: number }> {
    if (body.from === body.to) throw new BadRequestException({ code: 'LEARNING_TRANSLATE_SAME', message: 'Choose two different languages.' });
    const { items } = await this.modules.textForTranslation(auth, id, body.from);
    if (!items.length) throw new BadRequestException({ code: 'LEARNING_TRANSLATE_EMPTY', message: 'There is no course text to translate yet.' });
    const sent = new Set(items.map((i) => i.key));
    return this.agents.withRun(auth, 'learning_assignment', 'learning_module', id, { op: 'learning_translate', from: body.from, to: body.to, items: items.length }, undefined, async (run) => {
      const back: TranslationItem[] = [];
      for (const part of chunks(items)) {
        let out: z.infer<typeof translateOutput>;
        try {
          out = await this.agents.structured(auth, run, 'learning_assignment', 'learningTranslate', translateOutput, {
            from: `${body.from} (${CONTENT_LANGUAGE_LABEL[body.from]})`,
            to: `${body.to} (${CONTENT_LANGUAGE_LABEL[body.to]})`,
            items: untrusted('course_text', JSON.stringify(part)),
          });
        } catch (err) {
          if (err instanceof AgentOutputError) throw new UnprocessableEntityException({ code: 'AI_OUTPUT_UNUSABLE', message: err.message });
          throw err;
        }
        for (const it of out.items) if (sent.has(it.key) && it.text.trim()) back.push({ key: it.key, text: it.text.trim() });
      }
      const translation = versionFromItems(back);
      return { output: { translated: back.length, total: items.length }, rec: { translation, translated: back.length, total: items.length } };
    });
  }

  @Post('assignment-ai')
  @HttpCode(200)
  @RequirePermissions('ai:use')
  async tidy(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(assignmentAiSchema)) body: AssignmentAiInput): Promise<{ text: string }> {
    await this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertCanEdit(c, await moduleForManager(tx, c, id));
    });
    return this.agents.withRun(auth, 'learning_assignment', 'learning_module', id, { op: 'learning_assignment', length: body.text.length }, undefined, async (run) => {
      let out: z.infer<typeof outputSchema>;
      try {
        out = await this.agents.structured(auth, run, 'learning_assignment', 'learningAssignment', outputSchema, { assignment: untrusted('pasted_assignment', body.text) });
      } catch (err) {
        if (err instanceof AgentOutputError) throw new UnprocessableEntityException({ code: 'AI_OUTPUT_UNUSABLE', message: err.message });
        throw err;
      }
      return { output: { length: out.text.length }, rec: { text: out.text } };
    });
  }
}
