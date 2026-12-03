# 0117: Server memory that kept growing, and idle CPU

Date: 2026-12-03. Status: accepted.

## What was measured

The production build (API and worker as `node dist/main.js` and `node dist/worker.js`, MongoDB 7.0 with a
1 GB cache) was run with four simulated users for 3 rounds of 5 minutes of use and 3 minutes of rest: every page's
reads, new companies and tasks, the notification bell's held requests, and chat WebSockets opening and closing.
Memory was read every 30 seconds and the JavaScript heap was measured after a forced garbage collection each round.

| | glibc malloc (before) | jemalloc (after) |
|---|---|---|
| API at rest, rounds 1-3 | 685, 707, 713 MB | 327, 330, 334 MB |
| Worker at rest, rounds 1-3 | 769, 832, 836 MB | 373, 375, 374 MB |
| JavaScript heap in use (both) | about 119 MB every round | about 119 MB every round |

The JavaScript heap did not grow: no cache, timer, listener, socket or IMAP client was building up. The growth was
outside it. Calling `malloc_trim(0)` in the running processes (with gdb) took the API from 729 to 272 MB and the
worker from 797 to 300 MB at once, so it was memory already freed but kept by glibc's allocator (the Prisma query
engine, TLS and JSON parsing allocate there), not a leak in SampForce's code.

MongoDB grew steadily to its cache size and stayed there. Without `--wiredTigerCacheSizeGB` that size is half of the
server's memory minus 1 GB.

## Decisions

- The API image preloads jemalloc for Node (`LD_PRELOAD`, `MALLOC_CONF` with a 5 s decay). Chromium is started
  without it (`browserEnv` in crm/page-renderer.ts), since it has its own allocator.
- `deploy/docker-compose.prod.yml` caps MongoDB's cache (1 GB) and sets memory limits per container, a Node heap
  limit, and sizes for every tmpfs (a tmpfs is memory). All are settings in `.env`.
- The worker waits longer between passes while there is nothing to do: doubling from `WORKER_POLL_MS` (2 s) up to
  `WORKER_IDLE_POLL_MS` (10 s), and back to 2 s after any pass that did work. At rest MongoDB went from about 1,000
  commands a minute to about 300, the worker from 4-6 % of a core to about 1 %, MongoDB from 5 % to 1-2 %. Work
  queued while idle (an automation run, a webhook) can start up to 10 s later.
- The lead-target achievement check compared each lead with every other company (quadratic); it now keeps the
  earliest company per domain and per name and makes one pass.

## Not changed

The web (Next.js) container was not measured in this run; it gets a memory limit and heap limit only.
