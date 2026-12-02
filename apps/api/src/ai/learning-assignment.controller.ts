import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UnprocessableEntityException } from '@nestjs/common';
import { type AssignmentAiInput, assignmentAiSchema, z } from '@dealflow/types';
import { Auth, type AuthContext, RequireFeature, RequirePermissions } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { assertCanEdit, learningCaller, moduleForManager } from '../learning/access';
import { AgentOutputError, AgentsService } from './agents.service';
import { untrusted } from './redact';

const outputSchema = z.object({ text: z.string().trim().min(1).max(60_000) });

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
  ) {}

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
