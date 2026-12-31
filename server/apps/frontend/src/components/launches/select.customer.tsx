'use client';

import { uniqBy } from 'lodash';
import { type FC, useCallback, useMemo, useState } from 'react';
import { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/frontend/components/matrix/ui';
import { CalendarFilterMenu } from './calendar-filter-menu';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { useShallow } from 'zustand/react/shallow';
import { UserIcon } from '@gitroom/frontend/components/ui/icons';

export const SelectCustomer: FC<{
  onChange: (value: string) => void;
  integrations: Integrations[];
  customer?: string;
  list?: boolean;
}> = (props) => {
  const { onChange, integrations, customer: currentCustomer, list } = props;
  const { setCurrent } = useLaunchStore(
    useShallow((state) => ({
      setCurrent: state.setCurrent,
    })),
  );
  const toaster = useToaster();
  const t = useT();
  const [customer, setCustomer] = useState(currentCustomer || '');
  const totalCustomers = useMemo(() => {
    return uniqBy(integrations, (i) => i?.customer?.id).length;
  }, [integrations]);

  const selectCustomer = useCallback(
    (id: string, close?: () => void) => () => {
      toaster.show(t('customer_socials_selected', 'Customer socials selected'), 'success');
      setCustomer(id);
      onChange(id);
      close?.();
      setCurrent('global');
    },
    [onChange],
  );

  if (totalCustomers <= 1) {
    return null;
  }

  const customers = uniqBy(integrations, (u) => u?.customer?.name).filter((f) => f.customer?.name);

  const choices = (close?: () => void) => (
    <div className="flex min-w-0 flex-col gap-1 pb-2">
      <div className="px-2 py-1 text-[14px] font-[600] text-textItemBlur">
        {t('customers', 'Customers')}
      </div>
      {customers.map((p) => (
        <Button
          key={p.customer?.id}
          variant="toolbar"
          aria-pressed={customer === p.customer?.id}
          onClick={selectCustomer(p.customer?.id, close)}
        >
          <span className="min-w-0 flex-1 whitespace-normal text-start [overflow-wrap:anywhere]">
            {p.customer?.name}
          </span>
        </Button>
      ))}
    </div>
  );
  return list ? (
    choices()
  ) : (
    <CalendarFilterMenu
      label={t('select_customer_tooltip', 'Select Customer')}
      icon={
        <span aria-hidden>
          <UserIcon />
        </span>
      }
    >
      {choices}
    </CalendarFilterMenu>
  );
};
