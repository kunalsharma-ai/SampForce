import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CrmModule } from '../crm/crm.module';
import { EmailVerifierModule } from '../email-verifier/email-verifier.module';
import { SequencesModule } from '../sequences/sequences.module';
import { ExtensionConnectionsController, ExtensionController, ExtensionLinkedinController, LinkedinTargetsController } from './extension.controller';
import { LinkedinTargetsService } from './linkedin-targets.service';
import { LinkedinService } from './linkedin.service';
import { ExtensionLoginController } from './extension-login.controller';
import { ExtensionService } from './extension.service';

/** Phase 9: the browser extension's connections and lead capture; ADR 0120: people from LinkedIn pages; ADR 0121: target roles. */
@Module({
  imports: [AuthModule, CrmModule, SequencesModule, EmailVerifierModule],
  controllers: [ExtensionConnectionsController, ExtensionController, ExtensionLinkedinController, ExtensionLoginController, LinkedinTargetsController],
  providers: [ExtensionService, LinkedinService, LinkedinTargetsService],
  exports: [ExtensionService],
})
export class ExtensionModule {}
