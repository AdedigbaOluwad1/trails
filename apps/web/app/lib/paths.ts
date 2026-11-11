export const paths = {
  login: '/',
  dashboard: '/dashboard',
  cases: '/dashboard/cases',
  case: (id: string) => `/dashboard/cases/${id}`,
  insights: '/dashboard/insights',
  audit: '/dashboard/audit',
  team: '/dashboard/team',
  settings: '/dashboard/settings',
  platform: '/platform',
  changePassword: '/change-password',
  mfa: '/mfa',
} as const;
