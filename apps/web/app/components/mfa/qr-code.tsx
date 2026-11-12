import { useMemo } from 'react';
import qrcode from 'qrcode-generator';
import { cn } from '~/lib/cn';

const QUIET_ZONE = 4;

interface QrCodeProps {
  value: string;
  label: string;
  className?: string;
}

function toPath(value: string) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  let path = '';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
    }
  }
  return { path, size: count + QUIET_ZONE * 2 };
}

export function QrCode({ value, label, className }: QrCodeProps) {
  const { path, size } = useMemo(() => toPath(value), [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={cn('block aspect-square w-full rounded-md bg-qr-bg text-qr-fg', className)}
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}
