import type { ReactNode } from 'react';
import { CheckCircle2, CircleX, Hourglass, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from './primitives/alert';
import { Badge } from './primitives/badge';

export type StatusTone = 'neutral' | 'success' | 'warning' | 'error';

function statusIcon(tone: StatusTone) {
  return { success: CheckCircle2, neutral: Info, warning: TriangleAlert, error: CircleX }[tone];
}

export function Notice({
  tone = 'neutral',
  title,
  children,
  announce = tone === 'error',
}: {
  tone?: StatusTone;
  title?: string;
  children: ReactNode;
  announce?: boolean;
}) {
  const Icon = statusIcon(tone);
  return (
    <Alert
      variant={tone}
      className={`ui-notice ui-tone-${tone}`}
      role={announce ? (tone === 'error' ? 'alert' : 'status') : undefined}
    >
      <Icon size={18} aria-hidden="true" />
      <AlertDescription>
        {title && <AlertTitle>{title}</AlertTitle>}
        <div>{children}</div>
      </AlertDescription>
    </Alert>
  );
}

export function StatusLabel({
  tone = 'neutral',
  pending = false,
  waiting = false,
  children,
}: {
  tone?: StatusTone;
  pending?: boolean;
  waiting?: boolean;
  children: ReactNode;
}) {
  const Icon = pending ? LoaderCircle : waiting ? Hourglass : statusIcon(tone);
  return (
    <Badge
      variant={tone}
      className={`ui-status ui-tone-${tone}`}
      data-waiting={waiting || undefined}
      aria-busy={pending || undefined}
    >
      <Icon size={16} className={pending ? 'ui-spin' : undefined} aria-hidden="true" />
      <span>{children}</span>
    </Badge>
  );
}

export function LoadingState({
  label = '正在读取…',
  centered = false,
}: {
  label?: string;
  centered?: boolean;
}) {
  return (
    <div className="ui-loading" data-centered={centered} role="status" aria-busy="true">
      <LoaderCircle size={20} className="ui-spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
