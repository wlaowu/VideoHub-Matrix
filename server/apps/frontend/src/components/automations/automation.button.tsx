'use client';

import { FC, ReactNode } from 'react';
import { PlusIcon } from '@gitroom/frontend/components/ui/icons';
import { Button } from '@gitroom/frontend/components/matrix/ui';

// A small outlined action next to a setting, like "Add audio" in the composer.
export const AutomationButton: FC<{
  onClick: () => void;
  children: ReactNode;
  plus?: boolean;
  className?: string;
}> = ({ onClick, children, plus, className }) => (
  <Button type="button" variant="section" onClick={onClick} className={className}>
    {plus && <PlusIcon size={14} />}
    {children}
  </Button>
);
