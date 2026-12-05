import type { MOBILE_ONBOARDING_ICONS, MobileAccessStatus, MobileBannerTone, MobileBlockReason, MobilePlatform, MobileThemeMode } from '@dealflow/types';

/** Labels and badge tones for mobile access (ADR 0072), shared by the console and the Super Workspace settings. */
export const MOBILE_STATUS: Record<MobileAccessStatus, { label: string; tone: 'neutral' | 'primary' | 'success' | 'warning' | 'critical' }> = {
  OFF: { label: 'Not requested', tone: 'neutral' },
  REQUESTED: { label: 'Requested', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'critical' },
  SUSPENDED: { label: 'Suspended', tone: 'critical' },
  REVOKED: { label: 'Revoked', tone: 'critical' },
};

export const MOBILE_BLOCK: Record<MobileBlockReason, string> = {
  NOT_IN_PLAN: 'The plan does not include the mobile app.',
  NOT_APPROVED: 'Waiting for approval from the SampForce team.',
  SUSPENDED: 'Suspended by the SampForce team.',
  REVOKED: 'Withdrawn by the SampForce team.',
  NOT_ACTIVATED: 'Approved, but not switched on yet.',
  WORKSPACE_SUSPENDED: 'The workspace is suspended.',
};

export const PLATFORM_LABEL: Record<MobilePlatform, string> = { IOS: 'iPhone', ANDROID: 'Android', WEB: 'Web preview' };

/** Mobile Configuration Center (ADR 0072, M2): names for levels, notification types and phone actions. */
export const MOBILE_LEVEL_LABEL: Record<'SUPER' | 'MANAGER' | 'EXECUTIVE', string> = { SUPER: 'Super Workspace', MANAGER: 'Manager Workspace', EXECUTIVE: 'Executive Workspace' };

export const MOBILE_NOTIFICATION_LABEL: Record<string, string> = {
  task_assigned: 'Task assigned',
  task_due_soon: 'Task due soon',
  task_overdue: 'Task overdue',
  chat_message: 'New chat message',
  lead_assigned: 'Company assigned',
  follow_up_reminder: 'Follow-up reminder',
  target_update: 'Target update',
  announcement: 'Announcement',
  account_status: 'Account status changes',
  approval: 'Approval requests and decisions',
};

export const MOBILE_PHONE_ACTION_LABEL: Record<string, string> = { call: 'Call', email: 'Email', whatsapp: 'WhatsApp', directions: 'Directions', share: 'Share' };

/** Configuration Center labels for the app's look and welcome (ADR 0122). */
export const MOBILE_MODE_LABEL: Record<MobileThemeMode, string> = { system: 'Follow the phone', light: 'Light', dark: 'Dark' };
export const MOBILE_MOTION_LABEL = { full: 'Full: moving backgrounds and 3D cards', reduced: 'Gentle: fades only', off: 'Off: no motion' } as const;
export const MOBILE_BANNER_TONE_LABEL: Record<MobileBannerTone, string> = { info: 'Information', success: 'Good news', warning: 'Important', celebrate: 'Celebration' };
export const MOBILE_SLIDE_ICON_LABEL: Record<(typeof MOBILE_ONBOARDING_ICONS)[number], string> = {
  rocket: 'Rocket',
  sparkles: 'Sparkles',
  trophy: 'Trophy',
  people: 'People',
  flash: 'Lightning',
  'shield-checkmark': 'Shield',
  heart: 'Heart',
  globe: 'Globe',
};

