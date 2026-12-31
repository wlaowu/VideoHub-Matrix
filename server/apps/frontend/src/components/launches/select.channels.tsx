'use client';

import { Checkbox } from '@gitroom/frontend/components/matrix/ui';
import { type FC, useCallback, useMemo } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { uniqBy } from 'lodash';
import { useCalendar } from '@gitroom/frontend/components/launches/calendar.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { CalendarFilterMenu } from './calendar-filter-menu';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';

export const SelectChannels: FC<{
  list?: boolean;
}> = ({ list }) => {
  const { integrations, customer, selectedChannels, setSelectedChannels } = useCalendar();
  const t = useT();
  const channels = useMemo(
    () => integrations.filter((i) => !customer || i.customer?.id === customer),
    [integrations, customer],
  );

  const selectedIds = selectedChannels ?? channels.map((c) => c.id);
  const allSelected = channels.every((c) => selectedIds.includes(c.id));

  const toggleAll = useCallback(() => {
    setSelectedChannels(allSelected ? [] : null);
  }, [allSelected]);

  const toggle = useCallback(
    (id: string) => () => {
      const next = selectedIds.includes(id)
        ? selectedIds.filter((s) => s !== id)
        : [...selectedIds, id];
      setSelectedChannels(next.length === channels.length ? null : next);
    },
    [selectedIds, channels],
  );

  if (channels.length <= 1) {
    return null;
  }

  const options = (
    <div className="flex min-w-0 flex-col gap-1">
      {list && uniqBy(integrations, (i) => i?.customer?.id).length > 1 && (
        <div className="text-[14px] font-[600] text-textItemBlur">{t('channels', 'Channels')}</div>
      )}
      <div className="flex items-center justify-between gap-2 border-b border-newTableBorder px-2 pb-1">
        <Checkbox
          disableForm
          checked={allSelected}
          onChange={toggleAll}
          label={t('select_all', 'Select all')}
        />
        <span className="text-[13px] tabular-nums text-textItemBlur">
          {selectedIds.length} / {channels.length}
        </span>
      </div>
      {channels.map((channel) => (
        <div
          key={channel.id}
          className="relative flex min-w-0 items-center rounded-lg px-2 hover:bg-boxHover"
        >
          <Checkbox
            label={channel.name || channel.id}
            disableForm
            checked={selectedIds.includes(channel.id)}
            onChange={toggle(channel.id)}
            className={list ? 'w-full pe-20 py-2' : 'w-full pe-12 py-2'}
          />
          <span className="absolute end-3 flex items-center gap-2 pointer-events-none" aria-hidden>
            <ImageWithFallback
              src={channel.picture || '/no-picture.jpg'}
              fallbackSrc="/no-picture.jpg"
              width={28}
              height={28}
              alt=""
              className="rounded-lg"
            />
            {list && (
              <PlatformIcon
                identifier={channel.identifier}
                size={14}
                markClassName="bg-newBgColorInner"
              />
            )}
          </span>
        </div>
      ))}
    </div>
  );
  if (list) return options;
  return (
    <CalendarFilterMenu
      label={t('select_channels_tooltip', 'Select Channels')}
      icon={
        <>
          <SlidersHorizontal size={17} aria-hidden />
          <span>{t('channels', 'Channels')}</span>
          {!allSelected && (
            <span>
              {selectedIds.length} / {channels.length}
            </span>
          )}
        </>
      }
    >
      {options}
    </CalendarFilterMenu>
  );
};
