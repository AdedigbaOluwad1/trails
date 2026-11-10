import { ID_PREFIXES, MS_PER_HOUR, type StaffRole, type StaffStatus } from '@trails/shared';
import { MS_PER_DAY, nextId, type SeedContext } from './context';

interface Person {
  staffId: string;
  name: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  invitedBy: string | null;
  createdDaysAgo: number;
  signedInHoursAgo: number | null;
}

const PEOPLE: readonly Person[] = [
  {
    staffId: '100001',
    name: 'Dev Admin',
    email: 'dev@local',
    role: 'admin',
    status: 'active',
    invitedBy: null,
    createdDaysAgo: 200,
    signedInHoursAgo: 1,
  },
  {
    staffId: '100482',
    name: 'Ada Okafor',
    email: 'ada.okafor@bank.example',
    role: 'admin',
    status: 'active',
    invitedBy: null,
    createdDaysAgo: 120,
    signedInHoursAgo: 2,
  },
  {
    staffId: '100517',
    name: 'Chidi Okeke',
    email: 'chidi.okeke@bank.example',
    role: 'admin',
    status: 'active',
    invitedBy: 'ada.okafor@bank.example',
    createdDaysAgo: 90,
    signedInHoursAgo: 30,
  },
  {
    staffId: '100731',
    name: 'Tunde Bakare',
    email: 'tunde.bakare@bank.example',
    role: 'analyst',
    status: 'active',
    invitedBy: 'ada.okafor@bank.example',
    createdDaysAgo: 60,
    signedInHoursAgo: 5,
  },
  {
    staffId: '100905',
    name: 'Funmi Adebayo',
    email: 'funmi.adebayo@bank.example',
    role: 'viewer',
    status: 'active',
    invitedBy: 'chidi.okeke@bank.example',
    createdDaysAgo: 21,
    signedInHoursAgo: 52,
  },
  {
    staffId: '100288',
    name: 'Kunle Ogundipe',
    email: 'kunle.ogundipe@bank.example',
    role: 'analyst',
    status: 'suspended',
    invitedBy: 'ada.okafor@bank.example',
    createdDaysAgo: 45,
    signedInHoursAgo: 24 * 9,
  },
  {
    staffId: '100346',
    name: 'Zainab Bello',
    email: 'zainab.bello@bank.example',
    role: 'analyst',
    status: 'invited',
    invitedBy: 'ada.okafor@bank.example',
    createdDaysAgo: 1,
    signedInHoursAgo: null,
  },
];

export function buildTeam(ctx: SeedContext) {
  for (const person of PEOPLE) {
    const createdAt = ctx.now - person.createdDaysAgo * MS_PER_DAY;
    ctx.data.staff.push({
      id: nextId(ctx, ID_PREFIXES.staff, createdAt),
      staffId: person.staffId,
      name: person.name,
      email: person.email,
      role: person.role,
      status: person.status,
      invitedBy: person.invitedBy,
      createdAt,
      lastSignInAt:
        person.signedInHoursAgo === null ? null : ctx.now - person.signedInHoursAgo * MS_PER_HOUR,
    });
  }

  const events = [
    {
      actor: 'ada.okafor@bank.example',
      action: 'invited',
      target: 'zainab.bello@bank.example',
      detail: 'Invited as analyst',
      hoursAgo: 20,
    },
    {
      actor: 'ada.okafor@bank.example',
      action: 'suspended',
      target: 'kunle.ogundipe@bank.example',
      detail: 'Moved to another team',
      hoursAgo: 24 * 8,
    },
    {
      actor: 'chidi.okeke@bank.example',
      action: 'role_changed',
      target: 'funmi.adebayo@bank.example',
      detail: 'analyst to viewer',
      hoursAgo: 24 * 15,
    },
  ] as const;
  for (const event of events) {
    const createdAt = ctx.now - event.hoursAgo * MS_PER_HOUR;
    ctx.data.accessEvents.push({
      id: nextId(ctx, ID_PREFIXES.accessEvent, createdAt),
      actorEmail: event.actor,
      action: event.action,
      targetEmail: event.target,
      detail: event.detail,
      createdAt,
    });
  }
}
