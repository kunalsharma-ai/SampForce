import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module';
import { EmailChecker } from './email-checker';
import { EmailPatternController, EmailVerifierController } from './email-verifier.controller';
import { EmailPatternsService } from './email-patterns.service';
import { EmailVerifierService } from './email-verifier.service';

/** ADR 0110: the Email Verifier and the email pattern builder. Rule-based, no AI and no paid provider. */
@Module({
  imports: [CrmModule],
  controllers: [EmailVerifierController, EmailPatternController],
  providers: [EmailChecker, EmailVerifierService, EmailPatternsService],
  exports: [EmailVerifierService, EmailPatternsService],
})
export class EmailVerifierModule {}
