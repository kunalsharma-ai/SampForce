import { Module } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../common/env';
import { CrmModule } from '../crm/crm.module';
import { IntelligenceModule } from '../intelligence/intelligence.module';
import { AgentsService } from './agents.service';
import { AiController, ForecastController } from './ai.controller';
import { AiRunner } from './ai-runner.service';
import { AiService } from './ai.service';
import { CopilotTools } from './copilot-tools';
import { CopilotService } from './copilot.service';
import { EmailAssistantService } from './email-assistant.service';
import { ForecastPlanService } from './forecast-plan.service';
import { ForecastService } from './forecast.service';
import { AiProviderChain, platformHealthStore } from './ai-providers';
import { AI_PROVIDER, AiGateway } from './gateway.service';
import { PrismaService } from '../common/prisma.service';
import { RecordContextBuilder } from './record-context';
import { RetentionController } from './retention.controller';
import { CompanySummaryController } from './company-summary.controller';
import { CompanyEmailController } from './company-email.controller';
import { LearningAssignmentController } from './learning-assignment.controller';
import { RevenueModule } from '../revenue/revenue.module';
import { LearningModule } from '../learning/learning.module';
import { DeepgramClient } from '../meetings/deepgram';
import { MeetingRecordsController } from '../meetings/meeting-records.controller';
import { MeetingRecordsService } from '../meetings/meeting-records.service';
import { VoiceNotesController } from '../voice/voice-notes.controller';
import { VoiceNotesService } from '../voice/voice-notes.service';

/** Phase 4: AI gateway, Copilot, agents and forecasting. */
@Module({
  imports: [CrmModule, IntelligenceModule, RevenueModule, LearningModule],
  controllers: [AiController, ForecastController, MeetingRecordsController, VoiceNotesController, RetentionController, CompanySummaryController, CompanyEmailController, LearningAssignmentController],
  providers: [
    { provide: AI_PROVIDER, inject: [API_ENV, PrismaService], useFactory: (env: ApiEnv, prisma: PrismaService) => new AiProviderChain(env, platformHealthStore(prisma)) },
    AiGateway,
    AiService,
    RecordContextBuilder,
    ForecastService,
    ForecastPlanService,
    CopilotTools,
    CopilotService,
    AgentsService,
    EmailAssistantService,
    AiRunner,
    DeepgramClient,
    MeetingRecordsService,
    VoiceNotesService,
  ],
  exports: [AiRunner, AiGateway, AI_PROVIDER],
})
export class AiModule {}
