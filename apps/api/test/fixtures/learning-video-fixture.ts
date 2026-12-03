import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

/*
 * Stand-in video providers for Learning & Development (ADR 0097). The API reaches them through LEARNING_FIXTURE_URL as
 * /site/<host>/<path>. Two made-up YouTube videos: one with English captions (the sales training text), one without.
 * Nothing here is real.
 */

export const SALES_TEXT = readFileSync(join(__dirname, '../../src/learning/fixtures/sales-communication.txt'), 'utf8');
export const VIDEO_WITH_CAPTIONS = 'https://www.youtube.com/watch?v=SalesTrain01';
export const VIDEO_WITHOUT_CAPTIONS = 'https://youtu.be/NoCaption01';

/** What the made-up channel wrote under its video: a summary, chapters and links (ADR 0114). */
export const YT_DESCRIPTION = `How to keep a sales conversation on the buyer's needs.

Chapters:
0:00 Introduction
1:15 Ask before you pitch
5:30 Handling price objections
10:02 Closing the call

Download the checklist: https://example.org/checklist
#sales #training`;

/** A Google Drive file, a Dailymotion video and an ordinary page with Open Graph tags and an oEmbed link. */
export const DRIVE_LINK = 'https://drive.google.com/file/d/DriveVideo0123456/view?usp=sharing';
export const DAILYMOTION_LINK = 'https://www.dailymotion.com/video/x8sales1';
export const PAGE_LINK = 'https://training.example.org/videos/objections';

const player = (id: string, title: string, tracks: object[]) =>
  `<!doctype html><html><head><title>${title} - YouTube</title></head><body><script>var ytInitialPlayerResponse = ${JSON.stringify({
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: id, title, lengthSeconds: '754', author: 'SampForce Academy', shortDescription: YT_DESCRIPTION, keywords: ['sales', 'objections'], thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg?sqp=x`, width: 480 }] } },
    microformat: { playerMicroformatRenderer: { publishDate: '2026-10-05' } },
    captions: tracks.length ? { playerCaptionsTracklistRenderer: { captionTracks: tracks } } : undefined,
  })};var meta = {};</script></body></html>`;

/** The captions as YouTube's json3 format: one event per line of the text, headings left out. */
function json3(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/^- /, ''));
  return JSON.stringify({ events: lines.map((l, i) => ({ tStartMs: i * 4000, segs: [{ utf8: `${l}\n` }] })) });
}

export interface LearningVideoFixture {
  url: string;
  requests: string[];
  close(): Promise<void>;
}

export async function startLearningVideoFixture(): Promise<LearningVideoFixture> {
  const requests: string[] = [];
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://fixture');
    requests.push(u.pathname + u.search);
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };
    if (u.pathname === '/site/www.youtube.com/watch') {
      const v = u.searchParams.get('v');
      if (v === 'SalesTrain01') return send(200, 'text/html', player(v, 'Sales Communication Essentials', [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=SalesTrain01&lang=en', languageCode: 'en', name: { simpleText: 'English' } }]));
      if (v === 'NoCaption01') return send(200, 'text/html', player(v, 'Product Walkthrough', []));
      return send(404, 'text/html', 'not found');
    }
    if (u.pathname === '/site/www.youtube.com/api/timedtext' && u.searchParams.get('v') === 'SalesTrain01') {
      return send(200, 'application/json', json3(SALES_TEXT));
    }
    if (u.pathname === '/site/drive.google.com/file/d/DriveVideo0123456/view') {
      return send(200, 'text/html', '<html><head><meta property="og:title" content="Onboarding call.mp4 - Google Drive"><meta property="og:description" content="Recorded onboarding call for new sales executives."></head><body></body></html>');
    }
    if (u.pathname === '/site/api.dailymotion.com/video/x8sales1') {
      return send(200, 'application/json', JSON.stringify({ title: 'Cold calling in five steps', description: 'Five steps.\n00:00 Open\n01:30 Ask\n03:10 Close', duration: 300, thumbnail_720_url: 'https://s1.dmcdn.net/v/x8sales1/720', 'owner.screenname': 'Sales Lab', created_time: 1764547200, tags: ['calling'] }));
    }
    if (u.pathname === '/site/training.example.org/videos/objections') {
      return send(200, 'text/html', `<html><head><title>ignored</title>
        <meta property="og:title" content="Objections &amp; answers">
        <meta property="og:description" content="Twelve objections and how to answer them.&#10;0:00 Start&#10;2:40 Price&#10;6:15 Timing">
        <meta property="og:image" content="/img/objections.jpg">
        <meta property="og:site_name" content="Training Hub">
        <meta property="video:duration" content="540">
        <link rel="alternate" type="application/json+oembed" href="https://training.example.org/oembed?url=objections">
      </head><body>Video</body></html>`);
    }
    if (u.pathname === '/site/training.example.org/oembed') {
      return send(200, 'application/json', JSON.stringify({ title: 'Objections and answers', author_name: 'Training Hub team', provider_name: 'Training Hub' }));
    }
    send(404, 'text/plain', 'not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
