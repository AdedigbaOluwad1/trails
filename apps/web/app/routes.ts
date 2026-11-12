import { type RouteConfig, index, route } from '@react-router/dev/routes';

const isDev = process.env.NODE_ENV !== 'production';

const devRoutes = isDev
  ? [
      route('design', 'routes/gallery.tsx'),
      route('brand', 'routes/brand.tsx'),
      route('charts', 'routes/charts.tsx'),
    ]
  : [];

export default [
  index('routes/login.tsx'),
  route('change-password', 'routes/change-password.tsx'),
  route('mfa', 'routes/mfa.tsx'),
  route('recovery-codes', 'routes/recovery-codes.tsx'),
  route('dashboard', 'routes/shell.tsx', [
    index('routes/overview.tsx'),
    route('cases', 'routes/cases.tsx'),
    route('cases/:id', 'routes/case-detail.tsx'),
    route('insights', 'routes/insights.tsx'),
    route('audit', 'routes/audit.tsx'),
    route('approvals', 'routes/approvals.tsx'),
    route('tools', 'routes/tools.tsx'),
    route('tools/new', 'routes/tool-form.tsx', { id: 'tool-new' }),
    route('tools/:id', 'routes/tool-detail.tsx'),
    route('tools/:id/edit', 'routes/tool-form.tsx', { id: 'tool-edit' }),
    route('connections', 'routes/connections.tsx'),
    route('intake', 'routes/intake.tsx'),
    route('ledger', 'routes/ledger.tsx'),
    route('safety', 'routes/safety.tsx'),
    route('case-types', 'routes/case-types.tsx'),
    route('case-types/:id', 'routes/case-type-detail.tsx'),
    route('team', 'routes/team.tsx'),
    route('settings', 'routes/settings.tsx'),
    route('*', 'routes/not-found.tsx'),
  ]),
  route('platform', 'routes/platform-shell.tsx', [
    index('routes/platform-health.tsx'),
    route('tenants', 'routes/platform-tenants.tsx'),
    route('break-glass', 'routes/platform-break-glass.tsx'),
    route('*', 'routes/not-found.tsx', { id: 'platform-not-found' }),
  ]),
  ...devRoutes,
] satisfies RouteConfig;
