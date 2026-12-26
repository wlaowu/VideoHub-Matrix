import { useId, type ComponentProps, type ReactNode } from 'react';
import { Card as ShadcnCard, CardAction, CardContent, CardHeader } from './primitives/card';
import { cn } from './primitives/utils';

export function Surface({
  flush = false,
  className,
  ...props
}: ComponentProps<typeof ShadcnCard> & { flush?: boolean }) {
  return <ShadcnCard {...props} className={cn('ui-card', flush && 'ui-card-flush', className)} />;
}

export function Card({
  title,
  description,
  icon,
  actions,
  children,
  className = '',
  titleAs = 'h2',
  density = 'default',
  flush = false,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  titleAs?: 'h2' | 'h3';
  density?: 'default' | 'compact';
  flush?: boolean;
}) {
  const titleId = useId();
  const Heading = titleAs;
  return (
    <Surface
      flush={flush}
      className={cn(density === 'compact' && 'ui-card-compact', className)}
      aria-labelledby={titleId}
    >
      <CardHeader className="ui-card-heading">
        {icon ? (
          <div className="ui-card-heading-lead">
            <span className="ui-card-heading-icon" aria-hidden="true">
              {icon}
            </span>
            <div className="ui-card-heading-copy">
              <Heading id={titleId}>{title}</Heading>
              {description && <p className="secondary">{description}</p>}
            </div>
          </div>
        ) : (
          <div>
            <Heading id={titleId}>{title}</Heading>
            {description && <p className="secondary">{description}</p>}
          </div>
        )}
        {actions && <CardAction className="form-actions">{actions}</CardAction>}
      </CardHeader>
      {flush ? children : <CardContent className="ui-card-body">{children}</CardContent>}
    </Surface>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  actions,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <span className="ui-empty-icon" aria-hidden="true">
        {icon}
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {actions && <div className="form-actions">{actions}</div>}
    </div>
  );
}
