'use client';

import {
  useCalendar,
  ListStateFilter,
} from '@gitroom/frontend/components/launches/calendar.context';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { SelectCustomer } from '@gitroom/frontend/components/launches/select.customer';
import { SelectChannels } from '@gitroom/frontend/components/launches/select.channels';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import i18next from 'i18next';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { BottomSheet } from '@gitroom/frontend/components/ui/bottom.sheet.component';
import { Button, Pagination, paginationLabels } from '@gitroom/frontend/components/matrix/ui';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { SearchPostsModal } from '@gitroom/frontend/components/launches/search.posts.modal';

// Helper function to get start and end dates based on display type
function getDateRange(display: 'day' | 'week' | 'month' | 'list', referenceDate?: string) {
  const date = referenceDate ? newDayjs(referenceDate) : newDayjs();

  switch (display) {
    case 'day':
      return {
        startDate: date.format('YYYY-MM-DD'),
        endDate: date.format('YYYY-MM-DD'),
      };
    case 'week':
      return {
        startDate: date.startOf('isoWeek').format('YYYY-MM-DD'),
        endDate: date.endOf('isoWeek').format('YYYY-MM-DD'),
      };
    case 'month':
      return {
        startDate: date.startOf('month').format('YYYY-MM-DD'),
        endDate: date.endOf('month').format('YYYY-MM-DD'),
      };
    case 'list':
      return {
        startDate: date.format('YYYY-MM-DD'),
        endDate: date.format('YYYY-MM-DD'),
      };
  }
}

export const Filters = () => {
  const calendar = useCalendar();
  const t = useT();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const sheetId = useId();
  const modal = useModals();
  const desktopFilters = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!filtersOpen) return;
    const returnToToolbar = () => {
      const trigger = desktopFilters.current?.querySelector('button');
      if (trigger?.getClientRects().length) {
        setFiltersOpen(false);
        trigger.focus({ preventScroll: true });
      }
    };
    window.addEventListener('resize', returnToToolbar);
    return () => window.removeEventListener('resize', returnToToolbar);
  }, [filtersOpen]);

  // Set dayjs locale based on current language
  const currentLanguage = i18next.resolvedLanguage || 'en';
  dayjs.locale();

  // Calculate display date range text, short is the phone version
  const getDisplayText = (short?: boolean) => {
    const startDate = newDayjs(calendar.startDate);
    const endDate = newDayjs(calendar.endDate);

    switch (calendar.display) {
      case 'day':
        return startDate.format(short ? 'ddd (L)' : 'dddd (L)');
      case 'week':
        return `${startDate.format('L')} - ${endDate.format('L')}`;
      case 'month':
        return startDate.format('MMMM YYYY');
      default:
        return '';
    }
  };

  const setToday = useCallback(() => {
    const today = newDayjs();
    const currentRange = getDateRange(calendar.display as 'day' | 'week' | 'month');

    // Check if we're already showing today's range
    if (
      calendar.startDate === currentRange.startDate &&
      calendar.endDate === currentRange.endDate
    ) {
      return; // No need to set the same range
    }

    calendar.setFilters({
      startDate: currentRange.startDate,
      endDate: currentRange.endDate,
      display: calendar.display as 'day' | 'week' | 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setDay = useCallback(() => {
    // If already in day view and showing today, don't change
    if (calendar.display === 'day') {
      const todayRange = getDateRange('day');
      if (calendar.startDate === todayRange.startDate) {
        return;
      }
    }

    const range = getDateRange('day');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'day',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setWeek = useCallback(() => {
    // If already in week view and showing current week, don't change
    if (calendar.display === 'week') {
      const currentWeekRange = getDateRange('week');
      if (calendar.startDate === currentWeekRange.startDate) {
        return;
      }
    }

    const range = getDateRange('week');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'week',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setMonth = useCallback(() => {
    // If already in month view and showing current month, don't change
    if (calendar.display === 'month') {
      const currentMonthRange = getDateRange('month');
      if (calendar.startDate === currentMonthRange.startDate) {
        return;
      }
    }

    const range = getDateRange('month');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setList = useCallback(() => {
    if (calendar.display === 'list') {
      return;
    }

    const range = getDateRange('list');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'list',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setCalendarView = useCallback(() => {
    if (calendar.display !== 'list') {
      return;
    }

    const range = getDateRange('week');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'week',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setCustomer = useCallback(
    (customer: string) => {
      if (calendar.customer === customer) {
        return; // No need to set the same customer
      }
      calendar.setFilters({
        startDate: calendar.startDate,
        endDate: calendar.endDate,
        display: calendar.display as 'day' | 'week' | 'month',
        customer: customer,
      });
    },
    [calendar],
  );

  const next = useCallback(() => {
    const currentStart = newDayjs(calendar.startDate);
    let nextStart: dayjs.Dayjs;

    switch (calendar.display) {
      case 'day':
        nextStart = currentStart.add(1, 'day');
        break;
      case 'week':
        nextStart = currentStart.add(1, 'week');
        break;
      case 'month':
        nextStart = currentStart.add(1, 'month');
        break;
      default:
        nextStart = currentStart.add(1, 'week');
    }

    const range = getDateRange(
      calendar.display as 'day' | 'week' | 'month',
      nextStart.format('YYYY-MM-DD'),
    );
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: calendar.display as 'day' | 'week' | 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const previous = useCallback(() => {
    const currentStart = newDayjs(calendar.startDate);
    let prevStart: dayjs.Dayjs;

    switch (calendar.display) {
      case 'day':
        prevStart = currentStart.subtract(1, 'day');
        break;
      case 'week':
        prevStart = currentStart.subtract(1, 'week');
        break;
      case 'month':
        prevStart = currentStart.subtract(1, 'month');
        break;
      default:
        prevStart = currentStart.subtract(1, 'week');
    }

    const range = getDateRange(
      calendar.display as 'day' | 'week' | 'month',
      prevStart.format('YYYY-MM-DD'),
    );
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: calendar.display as 'day' | 'week' | 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const isListView = calendar.display === 'list';

  const openSearch = useCallback(() => {
    modal.openModal({
      id: 'search-posts',
      title: t('search_posts', 'Search posts'),
      closeOnClickOutside: true,
      closeOnEscape: true,
      withCloseButton: true,
      children: <SearchPostsModal calendar={calendar} />,
      size: '80%',
    });
  }, [modal, t, calendar]);

  const setListStateFilter = useCallback(
    (next: ListStateFilter) => () => {
      if (calendar.listState === next) return;
      calendar.setListState(next);
    },
    [calendar],
  );

  const listStateOptions: { value: ListStateFilter; label: string }[] = [
    { value: 'all', label: t('all', 'All') },
    { value: 'scheduled', label: t('scheduled', 'Scheduled') },
    { value: 'draft', label: t('draft', 'Draft') },
    { value: 'published', label: t('published', 'Published') },
  ];

  const views = [
    { value: 'day', label: t('day', 'Day'), action: setDay },
    // The old calendar icon returned from the list to the current week.
    { value: 'week', label: t('week', 'Week'), action: isListView ? setCalendarView : setWeek },
    { value: 'month', label: t('month', 'Month'), action: setMonth },
  ];
  const channelsLabel = t('select_channels', 'Select Channels');

  return (
    <div className="vh-date-tools flex flex-wrap items-center gap-2">
      {!isListView ? (
        <div className="vh-date-stepper flex min-w-0 items-center gap-2">
          <div
            className="vh-date-group flex min-w-0 items-center"
            role="group"
            aria-label={t('date', 'Date')}
          >
            <Button
              variant="toolbar"
              aria-label={t('previous_period', 'Previous period')}
              onClick={previous}
            >
              <ChevronLeft size={16} aria-hidden className="rtl:rotate-180" />
            </Button>
            <span className="vh-date-range" aria-live="polite" aria-atomic="true">
              <CalendarDays size={16} className="mobile:hidden" aria-hidden />
              <span className="mobile:hidden">{getDisplayText()}</span>
              <span className="hidden mobile:inline">{getDisplayText(true)}</span>
            </span>
            <Button variant="toolbar" aria-label={t('next_period', 'Next period')} onClick={next}>
              <ChevronRight size={16} aria-hidden className="rtl:rotate-180" />
            </Button>
          </div>
          <Button variant="toolbar" onClick={setToday}>
            {t('today', 'Today')}
          </Button>
        </div>
      ) : (
        <div className="vh-date-list-filters flex min-w-0 flex-wrap items-center gap-2">
          <div
            className={clsx(
              'min-w-[208px] mobile:min-w-0 mobile:order-2 mobile:w-full',
              !calendar.loading && calendar.listTotalPages <= 1 && 'mobile:hidden',
            )}
          >
            <Pagination
              variant="compact"
              labels={paginationLabels(t)}
              page={calendar.listPage + 1}
              totalPages={calendar.loading ? undefined : calendar.listTotalPages}
              disabled={calendar.loading}
              onChange={(next) => calendar.setListPage(next - 1)}
            />
          </div>
          <div
            className="vh-date-group vh-date-options flex"
            role="group"
            aria-label={t('status', 'Status')}
          >
            {listStateOptions.map((option) => (
              <Button
                key={option.value}
                variant="toolbar"
                aria-pressed={calendar.listState === option.value}
                onClick={setListStateFilter(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div
        className="vh-date-group vh-date-views flex"
        role="group"
        aria-label={t('calendar', 'Calendar')}
      >
        {views.map((view) => (
          <span className="flex" key={view.value}>
            <Button
              variant="toolbar"
              aria-pressed={calendar.display === view.value}
              onClick={view.action}
            >
              {view.label}
            </Button>
          </span>
        ))}
        <span className="flex">
          <Button variant="toolbar" aria-pressed={isListView} onClick={setList}>
            <List size={17} className="mobile:hidden" aria-hidden />
            {t('list', 'List')}
          </Button>
        </span>
      </div>
      <div ref={desktopFilters} className="contents mobile:hidden">
        <SelectCustomer
          customer={calendar.customer as string}
          onChange={setCustomer}
          integrations={calendar.integrations}
        />
        <SelectChannels />
      </div>
      {!calendar.readOnly && (
        <Button
          variant="icon"
          aria-label={t('search_posts', 'Search posts')}
          data-tooltip-id="tooltip"
          data-tooltip-content={t('search_posts', 'Search posts')}
          onClick={openSearch}
        >
          <Search size={18} aria-hidden />
        </Button>
      )}
      {calendar.integrations.length > 1 && (
        <span className="hidden mobile:flex">
          <Button
            variant="toolbar"
            data-mobile-filters=""
            aria-label={channelsLabel}
            aria-expanded={filtersOpen}
            aria-controls={filtersOpen ? sheetId : undefined}
            onClick={() => setFiltersOpen(true)}
          >
            <SlidersHorizontal size={17} aria-hidden />
            {calendar.selectedChannels && <span>{calendar.selectedChannels.length}</span>}
          </Button>
        </span>
      )}
      {filtersOpen && (
        <BottomSheet
          id={sheetId}
          title={channelsLabel}
          onClose={() => setFiltersOpen(false)}
          button={{
            label: t('done', 'Done'),
            onClick: () => setFiltersOpen(false),
          }}
        >
          <SelectCustomer
            list
            customer={calendar.customer as string}
            onChange={setCustomer}
            integrations={calendar.integrations}
          />
          <SelectChannels list />
        </BottomSheet>
      )}
    </div>
  );
};
