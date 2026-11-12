import { z } from '@hono/zod-openapi';
import { ACCESS_ACTIONS, STAFF_ROLES, STAFF_STATUSES } from '@trails/shared';
import { pageOf } from './common';

export const staffMemberSchema = z
  .object({
    id: z.string(),
    staff_id: z.string(),
    name: z.string(),
    email: z.string(),
    role: z.enum(STAFF_ROLES),
    status: z.enum(STAFF_STATUSES),
    invited_by: z.string().nullable(),
    created_at: z.number().int(),
    last_sign_in_at: z.number().int().nullable(),
  })
  .openapi('StaffMember');

export const invitedStaffSchema = staffMemberSchema
  .extend({ one_time_password: z.string() })
  .openapi('InvitedStaff');

export const passwordResetSchema = z
  .object({ email: z.string(), name: z.string(), one_time_password: z.string() })
  .openapi('PasswordReset');

export const mfaResetBodySchema = z
  .object({ reason: z.string().trim().min(3, 'Give a short reason.').max(300) })
  .openapi('MfaResetBody');

export const mfaResetResultSchema = z
  .object({ email: z.string(), name: z.string() })
  .openapi('MfaResetResult');

export const inviteStaffBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the person’s full name.').max(100),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid work email.'),
    staff_id: z
      .string()
      .trim()
      .regex(/^\d{4,8}$/, 'A staff ID is 4 to 8 digits.'),
    role: z.enum(STAFF_ROLES),
  })
  .openapi('InviteStaff');

export const updateStaffBodySchema = z
  .union([
    z.object({ role: z.enum(STAFF_ROLES) }).strict(),
    z.object({ status: z.enum(['suspended', 'active']) }).strict(),
  ])
  .openapi('UpdateStaff');

export const staffIdParam = z.object({
  id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'id', in: 'path' }, example: 'usr_01J9Z' }),
});

export const accessEventSchema = z
  .object({
    id: z.string(),
    actor_email: z.string(),
    action: z.enum(ACCESS_ACTIONS),
    target_email: z.string(),
    detail: z.string().nullable(),
    created_at: z.number().int(),
  })
  .openapi('AccessEvent');

export const accessEventPageSchema = pageOf(accessEventSchema, 'AccessEventPage');
