import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { CommSettingsController } from './comm-settings.controller';
import { CommSettingsService } from './comm-settings.service';

/** Communication Settings (ADR 0116). CommStore lives in the global mail module; Mail's services come from automation. */
@Module({ imports: [AutomationModule], controllers: [CommSettingsController], providers: [CommSettingsService], exports: [CommSettingsService] })
export class CommSettingsModule {}
