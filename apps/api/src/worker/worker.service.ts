import { CampaignSender } from '../email-campaigns/campaign-sender.service';
import { SampbidxChatService } from '../apps/sampbidx-chat.service';
import { TaskPlansService } from '../task-plans/task-plans.service';
import { PipsService } from '../recognition/pips.service';
import { RecognitionService } from '../recognition/recognition.service';
import { CrmRemindersService } from '../crm/crm-reminders.service';
import { FollowUpCadenceService } from '../crm/follow-up-cadence.service';
import { OrgExpiryRemindersService } from '../my-organization/org-expiry-reminders.service';
import { ClientWorkspaceSweep } from '../client-workspace/client-workspace-sweep.service';
import { LearningRemindersService } from '../learning/reminders.service';
import { WorkPulseRemindersService } from '../workpulse/reminders.service';
import { CompanyLogosService } from '../crm/company-logos.service';
import { EmailVerifierService } from '../email-verifier/email-verifier.service';
import { CompanyDiscoveryService } from '../company-discovery/company-discovery.service';
import { CompanyEnrichmentService } from '../crm/company-enrichment.service';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { AiRunner } from '../ai/ai-runner.service';
import { BillingService } from '../billing/billing.service';
import { ApprovalsService } from '../automation/approvals.service';
import { RecycleBinService } from '../team-approvals/recycle-bin.service';
import { TeamApprovalsService } from '../team-approvals/team-approvals.service';
import { EventRelay } from '../automation/event-relay.service';
import { WorkflowExecutor } from '../automation/executor.service';
import { ContractsService } from '../commercial/contracts.service';
import { API_ENV, type ApiEnv } from '../common/env';
import { IntegrationsService } from '../integrations/integrations.service';
import { SuccessService } from '../revenue/success.service';
import { GamificationService } from '../gamification/gamification.service';
import { WebsiteEnquirySync } from '../website-enquiries/website-enquiry-sync.service';
import { ProspectsService } from '../prospects/prospects.service';
import { DealHealthService } from '../intelligence/deal-health.service';
import { SequenceRunner } from '../sequences/sequence-runner.service';
import { WebhookDeliverer } from '../webhooks/delivery.service';
import { workerItems, workerLastTick, workerTicks } from '../observability/metrics';
import { errorMessage } from './queue';
import { ConsoleSystemService } from '../operator/console-system.service';
import { MobilePushService } from '../mobile/push/mobile-push.service';
import { CompanyClosureService } from '../tenants/company-closure.service';
import { ConsoleNotificationSweep } from '../operator/console-notifications.service';
import { ConsoleHealthService } from '../operator/console-health.service';
import { ConsoleOverviewService } from '../operator/console-overview.service';

/**
 * How long to wait before the next pass. A pass that did anything means more may be queued, so the next one comes at
 * WORKER_POLL_MS. A pass that found nothing doubles the wait, up to WORKER_IDLE_POLL_MS: an idle server checked its
 * queues 30 times a minute (about 1,000 database commands a minute, and CPU in the worker and MongoDB around the
 * clock) for nothing.
 */
export function nextPollDelay(previous: number, counts: object, env: Pick<ApiEnv, 'WORKER_POLL_MS' | 'WORKER_IDLE_POLL_MS'>): number {
  const busy = Object.values(counts).some((n) => typeof n === 'number' && n > 0);
  if (busy) return env.WORKER_POLL_MS;
  return Math.min(Math.max(previous * 2, env.WORKER_POLL_MS), Math.max(env.WORKER_POLL_MS, env.WORKER_IDLE_POLL_MS));
}

export interface WorkerTick {
  /** Team approvals expired or escalated, and deleted items past their keep period removed (ADR 0098). */
  teamApprovals: number;
  deletedItemsPurged: number;
  events: number;
  executions: number;
  deliveries: number;
  approvalsExpired: number;
  syncs: number;
  aiRuns: number;
  contracts: number;
  health: number;
  billing: number;
  sequences: number;
  /** Badges awarded by the hourly gamification sweep. */
  badges: number;
  /** Website enquiries pulled from the website API, and SampForce statuses sent back to it (ADR 0095). */
  websiteEnquiries: number;
  prospectImports: number;
  /** Follow-up and RFQ deadline reminders sent (ADR 0062). */
  reminders: number;
  /** Contacts moved into Follow-ups once the period after their first email passed (ADR 0096). */
  cadenceMoves: number;
  /** Company logos looked up from company websites (ADR 0070). */
  logos: number;
  /** Company auto-fill runs (ADR 0076). */
  autofills: number;
  /** Addresses checked by the Email Verifier (ADR 0110). */
  emailChecks: number;
  /** Company Discovery background refills started (ADR 0119). */
  discoveryRefills: number;
  /** Phone notifications sent through Expo (ADR 0072, M8). */
  pushes: number;
  /** Closed companies whose 30 days passed, erased (workspace redesign W7). */
  erasures: number;
  /** Console notifications delivered to operators (ADR 0074, C3b). */
  consoleNotifications: number;
  /** Learning deadline reminders sent (ADR 0097), once a minute. */
  learningReminders: number;
  /** WorkPulse daily work status reminders and missed-deadline notices (ADR 0126), once a minute. */
  workPulse: number;
  /** Clients whose health score was measured (ADR 0074, C5): each once a day, and again after the weights change. */
  clientHealth: number;
  /** SampBidx chat messages tried again (ADR 0078). */
  sampbidxChat: number;
  /** Recurring task instances made, counted, closed and reminded (ADR 0096). */
  taskPlans: number;
  /** Employee of the Month targets counted (and month-end selections) and improvement plans counted (ADR 0102). */
  recognition: number;
  /** Expiry reminders for My Organization documents (ADR 0100). */
  orgDocuments: number;
  /** Campaign emails sent in batches (ADR 0132). */
  campaignEmails: number;
  clientWorkspace: number;
}

/**
 * The background worker: one loop that drains the database-backed queues (outbox, workflow runs,
 * webhook deliveries, approval expiry, mailbox sync, queued AI agent runs, contract expiry and renewal reminders, customer health, trial expiry and dunning, sequence sends, company logo look-ups). Safe to run several copies; every claim uses
 * a conditional update that takes a lease (worker/queue.ts), so exactly one copy wins each item.
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(WorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;
  private lastTickAt = Date.now();

  constructor(
    private readonly relay: EventRelay,
    private readonly executor: WorkflowExecutor,
    private readonly deliverer: WebhookDeliverer,
    private readonly approvals: ApprovalsService,
    private readonly teamApprovals: TeamApprovalsService,
    private readonly recycleBin: RecycleBinService,
    private readonly integrations: IntegrationsService,
    private readonly aiRunner: AiRunner,
    private readonly contracts: ContractsService,
    private readonly success: SuccessService,
    private readonly dealHealth: DealHealthService,
    private readonly billing: BillingService,
    private readonly sequences: SequenceRunner,
    private readonly gamification: GamificationService,
    private readonly websiteEnquiries: WebsiteEnquirySync,
    private readonly prospects: ProspectsService,
    private readonly sampbidxChat: SampbidxChatService,
    private readonly taskPlans: TaskPlansService,
    private readonly recognition: RecognitionService,
    private readonly pips: PipsService,
    private readonly reminders: CrmRemindersService,
    private readonly cadence: FollowUpCadenceService,
    private readonly logos: CompanyLogosService,
    private readonly emailChecks: EmailVerifierService,
    private readonly discovery: CompanyDiscoveryService,
    private readonly autofill: CompanyEnrichmentService,
    private readonly pushes: MobilePushService,
    private readonly closures: CompanyClosureService,
    private readonly consoleNotices: ConsoleNotificationSweep,
    private readonly clientHealth: ConsoleHealthService,
    private readonly overview: ConsoleOverviewService,
    private readonly orgDocuments: OrgExpiryRemindersService,
    private readonly clientWorkspace: ClientWorkspaceSweep,
    private readonly learningReminders: LearningRemindersService,
    private readonly workPulse: WorkPulseRemindersService,
    private readonly system: ConsoleSystemService,
    private readonly campaignSender: CampaignSender,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** The API process runs the loop only when RUN_WORKER_IN_PROCESS is set; `worker.ts` always starts it. */
  onApplicationBootstrap(): void {
    if (this.env.RUN_WORKER_IN_PROCESS) this.start();
  }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    this.log.log(`worker polling every ${this.env.WORKER_POLL_MS} ms (up to ${Math.max(this.env.WORKER_POLL_MS, this.env.WORKER_IDLE_POLL_MS)} ms while idle)`);
    let delay = this.env.WORKER_POLL_MS;
    const loop = async () => {
      if (this.stopped) return;
      this.running = this.tick().then(
        (counts) => {
          workerTicks.inc({ outcome: 'ok' });
          for (const [queue, n] of Object.entries(counts)) if (n) workerItems.inc({ queue }, n);
          delay = nextPollDelay(delay, counts, this.env);
        },
        (err) => {
          workerTicks.inc({ outcome: 'error' });
          this.log.error({ err: errorMessage(err) }, 'worker tick failed');
          delay = this.env.WORKER_POLL_MS;
        },
      );
      await this.running;
      this.lastTickAt = Date.now();
      // The Console header reads this to tell whether background work is running (control-center K1).
      await this.system.beat();
      workerLastTick.set(this.lastTickAt / 1000);
      if (!this.stopped) this.timer = setTimeout(loop, delay);
    };
    this.timer = setTimeout(loop, 0);
  }

  /** Healthy while passes keep finishing within five minutes (a failed pass still counts: the loop is alive and retries). */
  isHealthy(): boolean {
    return !this.stopped && Date.now() - this.lastTickAt < Math.max(300_000, this.env.WORKER_POLL_MS * 10, this.env.WORKER_IDLE_POLL_MS * 3);
  }

  /** One pass over every queue. Relays first so new events start their workflows in the same tick. */
  // Counted from start-up: the Console sweeps read across every client (seconds on a large platform), so a freshly
  // started worker does its own queues first and the first cross-client sweep waits one interval.
  private lastConsoleSweep = Date.now();
  private lastLearningSweep = 0;

  async tick(): Promise<WorkerTick> {
    const events = await this.relay.relayBatch();
    const executions = await this.executor.runDue();
    const deliveries = await this.deliverer.deliverDue();
    const approvalsExpired = await this.approvals.expireDue();
    const teamApprovals = await this.teamApprovals.sweep();
    const deletedItemsPurged = await this.recycleBin.sweep();
    const syncs = await this.integrations.syncDue();
    const aiRuns = await this.aiRunner.runDue();
    const contracts = await this.contracts.runDue();
    const health = (await this.success.sweep()) + (await this.dealHealth.sweep());
    const billing = await this.billing.runDue();
    const sequences = await this.sequences.runDue();
    const campaignEmails = await this.campaignSender.runDue();
    const badges = await this.gamification.sweep();
    const websiteEnquiries = await this.websiteEnquiries.sweep();
    const prospectImports = await this.prospects.sweep();
    // Before reminders, so a follow-up created now is in this pass's morning summary.
    const cadenceMoves = await this.cadence.moveDue();
    const reminders = await this.reminders.sweep();
    const logos = await this.logos.runDue();
    const autofills = await this.autofill.runDue();
    // New addresses anywhere in the CRM are queued first, so they are checked in the same pass (ADR 0110).
    const emailChecks = (await this.emailChecks.discover()) + (await this.emailChecks.runDue());
    const discoveryRefills = this.discovery.runDue();
    // After everything that notifies, so a reminder written in this pass reaches phones in the same pass.
    const pushes = await this.pushes.sendDue();
    const erasures = await this.closures.eraseDue();
    const sampbidxChat = await this.sampbidxChat.sweep();
    const taskPlans = await this.taskPlans.sweep();
    const recognition = (await this.recognition.sweep()) + (await this.pips.sweep());
    const orgDocuments = await this.orgDocuments.sweep();
    const clientWorkspace = await this.clientWorkspace.sweep();
    let learningReminders = 0;
    if (Date.now() - this.lastLearningSweep >= 60_000) {
      this.lastLearningSweep = Date.now();
      learningReminders = await this.learningReminders.sweep();
    }
    const workPulse = await this.workPulse.sweep();
    // Console notifications once a minute: they read across every client, so not on every tick.
    // Client health scores (ADR 0074, C5) on the same once-a-minute pace: each client is measured once a day.
    let consoleNotifications = 0;
    let clientHealth = 0;
    if (Date.now() - this.lastConsoleSweep >= this.env.CONSOLE_NOTIFY_INTERVAL_MS) {
      this.lastConsoleSweep = Date.now();
      consoleNotifications = await this.consoleNotices.sweep();
      clientHealth = await this.clientHealth.sweep();
      // The Overview's KPI values for today (C5b), once a day.
      await this.overview.snapshot();
    }
    return { teamApprovals, deletedItemsPurged, events, executions, deliveries, approvalsExpired, syncs, aiRuns, contracts, health, billing, sequences, badges, websiteEnquiries, prospectImports, reminders, cadenceMoves, logos, autofills, emailChecks, discoveryRefills, pushes, erasures, consoleNotifications, clientHealth, sampbidxChat, taskPlans, recognition, orgDocuments, learningReminders, workPulse, campaignEmails, clientWorkspace };
  }

  /** Runs ticks until the queues are idle (tests and the "run now" paths use this). */
  async drain(maxTicks = 10): Promise<WorkerTick[]> {
    const ticks: WorkerTick[] = [];
    for (let i = 0; i < maxTicks; i++) {
      const t = await this.tick();
      ticks.push(t);
      if (t.events + t.executions + t.deliveries + t.approvalsExpired + t.syncs + t.aiRuns + t.contracts + t.sequences === 0) break;
    }
    return ticks;
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
    await this.logos.settle();
    await this.autofill.settle();
    await this.emailChecks.settle();
    await this.discovery.settle();
  }
}
