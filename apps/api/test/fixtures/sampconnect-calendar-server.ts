import { startSampConnectCalendar } from './sampconnect-calendar-fixture';

/** The SampConnect calendar stand-in on a fixed port, for the browser tests (SAMPCONNECT_FIXTURE_PORT, default 4995). */
const port = Number(process.env.SAMPCONNECT_FIXTURE_PORT ?? 4995);
void startSampConnectCalendar(port).then((f) => console.warn(`SampConnect calendar fixture on ${f.url}`));
