import type { ReactNode } from 'react';
import {
  Activity,
  Archive,
  Ban,
  CheckCircle2,
  CircleX,
  Clock3,
  FlaskConical,
  Hourglass,
  Link2Off,
  MonitorCheck,
  SearchCheck,
  Server,
  ShieldCheck,
  TriangleAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import './status-badge.css';

// Keep workflow states distinct even when they share a color or have no current evidence.
const badges = {
  PENDING: [Activity, 'info'],
  CONFIRMED: [CheckCircle2, 'success'],
  REVIEW: [SearchCheck, 'warning'],
  FAILED: [CircleX, 'danger'],
  online: [Wifi, 'success'],
  offline: [WifiOff, 'neutral'],
  BOUND: [MonitorCheck, 'success'],
  APPROVED: [Hourglass, 'warning'],
  EXPIRED: [Clock3, 'warning'],
  DISABLED: [Ban, 'danger'],
  UNBOUND: [Link2Off, 'neutral'],
  LEGACY: [Archive, 'neutral'],
  restricted: [TriangleAlert, 'warning'],
  normal: [ShieldCheck, 'success'],
  mock: [FlaskConical, 'neutral'],
  tikhub: [Server, 'info'],
  disabled: [Ban, 'neutral'],
} as const;

export function StatusBadge({
  state,
  children,
}: {
  state: keyof typeof badges;
  children: ReactNode;
}) {
  const [Icon, tone] = badges[state] ?? [TriangleAlert, 'neutral'];
  return (
    <span className="vh-status" data-state={state} data-tone={tone}>
      <Icon size={14} aria-hidden="true" strokeWidth={2} />
      {children}
    </span>
  );
}
