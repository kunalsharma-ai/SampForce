import { Global, Module } from '@nestjs/common';
import { OwnServersStore } from '../own-servers/own-servers.store';
import { MailerService } from './mailer.service';
import { CommStore } from '../communication-settings/comm-store';

/** SampForce's own email, and the reader of each workspace's own email and AI servers (ADR 0068). */
@Global()
@Module({ providers: [MailerService, OwnServersStore, CommStore], exports: [MailerService, OwnServersStore, CommStore] })
export class MailModule {}
