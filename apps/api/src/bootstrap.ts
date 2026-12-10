import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { json } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { loadApiEnv } from '@dealflow/config';
import { AppModule } from './app.module';
import { httpMetricsMiddleware } from './observability/metrics';
import { buildOpenApiDocument } from './openapi/document';
import { requestLanguageMiddleware } from './common/request-language';
import { auditContextMiddleware } from './common/audit-context';

export async function createApp(): Promise<INestApplication> {
  const env = loadApiEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true });
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('api/v1');
  app.use(httpMetricsMiddleware);
  app.use(requestLanguageMiddleware);
  app.use(auditContextMiddleware);
  app.use(helmet());
  // Lists of records are large JSON; gzip makes them several times smaller, which matters most behind a gateway that
  // passes the API's answers on as they are (a plain nginx in front of /api/v1, ADR 0125). Caddy leaves them alone.
  // Byte-range answers (learning videos and files) stay as they are, so their offsets keep matching.
  app.use(compression({ threshold: 1024, filter: (req, res) => !req.headers.range && compression.filter(req, res) }));
  app.use(cookieParser());
  // Replaces Nest's default JSON parser so SCIM clients' application/scim+json bodies are parsed too.
  // 1 MB fits a pasted meeting transcript (up to 200,000 characters); recordings stream past the parsers.
  // Imports carry the whole CSV file as text (up to 2 MB), so their route takes more than the 1 MB default.
  app.use('/api/v1/imports', json({ limit: '4mb' }));
  // Mail with attachments (ADR 0111): up to 15 MB of files, sent as base64.
  app.use('/api/v1/mail/send', json({ limit: '22mb' }));
  // A signature for certificates (ADR 0127): a photo or scan of up to 3 MB, sent as a base64 data URL.
  app.use('/api/v1/learning/signatures', json({ limit: '5mb' }));
  // SampBidx chat messages (ADR 0078) carry their files inline, base64 encoded (20 MB at most). The signature covers
  // the exact bytes, so the raw body is kept as on every other route.
  app.use('/api/v1/apps/sampbidx/callbacks', json({ limit: '28mb', verify: (req, _res, buf) => void ((req as { rawBody?: Buffer }).rawBody = Buffer.from(buf)) }));
  app.useBodyParser('json', { type: ['application/json', 'application/scim+json'], limit: '1mb' });
  app.enableCors({ origin: env.WEB_ORIGINS.split(',').map((o) => o.trim()), credentials: true });
  // Express runs behind the Next.js proxy / load balancer; trust one hop for client IPs.
  (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', 1);
  app.enableShutdownHooks();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  SwaggerModule.setup('api/v1/docs', app, buildOpenApiDocument() as any, { jsonDocumentUrl: 'api/v1/openapi.json' });
  return app;
}
