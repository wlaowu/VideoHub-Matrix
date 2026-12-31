'use client';

import React, { FC, ReactNode, useLayoutEffect, useRef } from 'react';
import { ChevronRightIcon, CloseIcon } from '@gitroom/frontend/components/ui/icons';
import { Button } from '@gitroom/frontend/components/matrix/ui';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const BottomSheetHeader: FC<{
  title: ReactNode;
  onClose: () => void;
}> = ({ title, onClose }) => {
  const t = useT();
  return (
    <>
      <div className="self-center w-[33px] h-[4px] mb-[8px] rounded-[2px] bg-newSep" />
      <div className="flex shrink-0 items-center gap-2 min-h-12 mb-2 px-4">
        <div className="flex-1 text-[18px] font-[600]">{title}</div>
        <Button variant="icon" aria-label={t('close', 'Close')} onClick={onClose}>
          <span aria-hidden>
            <CloseIcon />
          </span>
        </Button>
      </div>
    </>
  );
};

export const BottomSheetButton: FC<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
}> = ({ label, onClick, disabled }) => {
  return (
    <div className="px-[16px] pt-[12px]">
      <Button variant="editor" disabled={disabled} onClick={onClick} className="w-full">
        {label}
      </Button>
    </div>
  );
};

// slides up from the bottom of the screen, opened from the mobile layout
export const BottomSheet: FC<{
  id?: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
  // the main action under the content, like Done or Save
  button?: { label: string; onClick: () => void; disabled?: boolean };
}> = ({ id, title, onClose, children, button }) => {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const trigger = document.activeElement;
    const sheet = panel.current;
    const alreadyOpen = document.body.classList.contains('bottomSheetOpen');
    document.body.classList.add('bottomSheetOpen');
    sheet?.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      if (!alreadyOpen) document.body.classList.remove('bottomSheetOpen');
      // A layout change may already have moved focus to a replacement trigger.
      if (
        trigger instanceof HTMLElement &&
        trigger.isConnected &&
        (document.activeElement === document.body || sheet?.contains(document.activeElement))
      )
        trigger.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[600] flex flex-col justify-end">
      <div
        onClick={onClose}
        className="absolute inset-0 bg-popup backdrop-blur-[8px] animate-fadeIn touch-none"
      />
      <section
        id={id}
        aria-label={title}
        ref={panel}
        className="relative max-h-[90%] flex flex-col bg-newBgColorInner rounded-t-[20px] pt-2 pb-[max(16px,env(safe-area-inset-bottom))] animate-fade"
        onKeyDown={(event) => {
          if (event.defaultPrevented) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
          if (event.key !== 'Tab') return;
          const controls = event.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, input:enabled:not([type="hidden"]), a[href], select:enabled, textarea:enabled, [tabindex="0"]',
          );
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (document.activeElement === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }}
      >
        <BottomSheetHeader title={title} onClose={onClose} />
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-[16px] scrollbar scrollbar-thumb-newColColor scrollbar-track-newBgColorInner">
          {children}
        </div>
        {button && <BottomSheetButton {...button} />}
      </section>
    </div>
  );
};

export const BottomSheetRow: FC<{
  icon: ReactNode;
  label: string;
  onClick: () => void;
}> = ({ icon, label, onClick }) => {
  return (
    <div
      onClick={onClick}
      className="flex items-center gap-[12px] py-[8px] cursor-pointer select-none"
    >
      <div className="text-[#A3A3A3]">{icon}</div>
      <div className="flex-1 text-[15px] font-[600]">{label}</div>
      <ChevronRightIcon size={20} className="text-[#A3A3A3] rtl:rotate-180" />
    </div>
  );
};
