import { type RouteConfig, index, route } from '@react-router/dev/routes';

export default [
  index('routes/gallery.tsx'),
  route('brand', 'routes/brand.tsx'),
  route('charts', 'routes/charts.tsx'),
] satisfies RouteConfig;
