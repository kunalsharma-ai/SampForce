import type { DuplicateMatch } from './company-crm';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: { path: string; message: string }[];
    /** DUPLICATE_COMPANY / DUPLICATE_EMPLOYEE (ADR 0118): the saved records that already hold these details. */
    duplicates?: DuplicateMatch[];
  };
}
