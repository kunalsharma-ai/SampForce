import { Module } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { LearningCertificateTemplatesService } from './certificate-templates.service';
import { LearningCertificatesService } from './certificates.service';
import { LearningFilesService } from './files.service';
import { LearningLearnerService } from './learner.service';
import { LearningLibraryController } from './library.controller';
import { LearningLibraryService } from './library.service';
import { LearningController, LearningVerifyController } from './learning.controller';
import { LearningManageService } from './manage.service';
import { LearningModulesService } from './modules.service';
import { LearningRemindersService } from './reminders.service';

/** Learning & Development (ADR 0097). */
@Module({
  controllers: [LearningController, LearningLibraryController, LearningVerifyController],
  providers: [LearningModulesService, LearningLibraryService, LearningFilesService, LearningLearnerService, LearningManageService, LearningCertificatesService, LearningCertificateTemplatesService, LearningRemindersService, NotificationsService],
  exports: [LearningRemindersService, LearningModulesService],
})
export class LearningModule {}
