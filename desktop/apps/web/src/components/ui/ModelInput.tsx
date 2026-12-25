import { ChevronDown } from 'lucide-react';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { OverlayVisibilityContext } from './OverlayVisibility';
import { Button } from './primitives/button';
import { Input } from './primitives/input';
import { Popover, PopoverAnchor, PopoverContent } from './primitives/popover';

/** Suggestions remain editable: an unlisted model identifier must survive blur and saving. */
export function ModelInput({
  id,
  label,
  value,
  options,
  onValueChange,
  disabled,
  describedBy,
}: {
  id: string;
  label: string;
  value: string;
  options: readonly string[];
  onValueChange: (value: string) => void;
  disabled?: boolean;
  describedBy?: string;
}) {
  const visible = useContext(OverlayVisibilityContext);
  const inactive = Boolean(disabled) || !visible;
  const listboxId = useId();
  const groupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const optionsKey = JSON.stringify(options);
  // Polling or a draft edit may recreate the array without changing the choices.
  const uniqueOptions = useMemo(() => [...new Set(options)], [optionsKey]);

  const filteredOptions = useMemo(() => {
    if (showAll || !value.trim()) return uniqueOptions;
    const needle = value.toLowerCase();
    return uniqueOptions.filter((option) => option.toLowerCase().includes(needle));
  }, [uniqueOptions, value, showAll]);

  const isOpen = open && !inactive && filteredOptions.length > 0;

  useEffect(() => {
    if (inactive) setOpen(false);
  }, [inactive]);

  useEffect(() => {
    if (activeIndex >= filteredOptions.length) {
      setActiveIndex(filteredOptions.length - 1);
    }
  }, [activeIndex, filteredOptions.length]);

  return (
    <div className="ui-model-input">
      <Popover
        open={isOpen}
        onOpenChange={(next) => {
          if (!inactive) setOpen(next);
          else setOpen(false);
        }}
      >
        <PopoverAnchor asChild>
          <div ref={groupRef} className="ui-model-group">
            <Input
              ref={inputRef}
              id={id}
              name={id}
              role="combobox"
              aria-label={label}
              aria-describedby={describedBy}
              aria-expanded={isOpen}
              aria-controls={isOpen ? listboxId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={
                isOpen && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
              }
              className="ui-input"
              value={value}
              disabled={disabled}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => {
                setShowAll(false);
                setActiveIndex(-1);
                onValueChange(event.target.value);
                if (!inactive) setOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  if (!isOpen) {
                    setShowAll(true);
                    setOpen(true);
                    setActiveIndex(0);
                  } else {
                    setActiveIndex((prev) =>
                      filteredOptions.length ? (prev + 1) % filteredOptions.length : -1,
                    );
                  }
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  if (!isOpen) {
                    setShowAll(true);
                    setOpen(true);
                    setActiveIndex(filteredOptions.length - 1);
                  } else {
                    setActiveIndex((prev) =>
                      filteredOptions.length
                        ? (prev - 1 + filteredOptions.length) % filteredOptions.length
                        : -1,
                    );
                  }
                } else if (event.key === 'Enter' && isOpen && activeIndex >= 0) {
                  event.preventDefault();
                  const chosen = filteredOptions[activeIndex];
                  if (chosen !== undefined) {
                    onValueChange(chosen);
                    setOpen(false);
                  }
                } else if (event.key === 'Escape' && isOpen) {
                  event.preventDefault();
                  event.stopPropagation();
                  setOpen(false);
                } else if (event.key === 'Tab') {
                  setOpen(false);
                }
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="none"
              tabIndex={-1}
              className="ui-control-action"
              aria-label={`查看${label}建议`}
              aria-haspopup="listbox"
              aria-expanded={isOpen}
              disabled={disabled || !uniqueOptions.length}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                if (isOpen) {
                  setOpen(false);
                  return;
                }
                inputRef.current?.focus({ preventScroll: true });
                setShowAll(true);
                setActiveIndex(0);
                setOpen(true);
              }}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </Button>
          </div>
        </PopoverAnchor>
        <PopoverContent
          style={{ minWidth: 'var(--radix-popover-trigger-width)' }}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (
              event.target instanceof Node &&
              groupRef.current &&
              groupRef.current.contains(event.target)
            ) {
              event.preventDefault();
            }
          }}
        >
          <div id={listboxId} role="listbox" aria-label={label} className="ui-choice-list">
            {filteredOptions.map((option, index) => (
              <div
                key={option}
                id={`${listboxId}-opt-${index}`}
                role="option"
                aria-selected={option === value}
                data-selected={option === value || undefined}
                data-focused={index === activeIndex || undefined}
                className="ui-choice-option"
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => {
                  onValueChange(option);
                  setOpen(false);
                  inputRef.current?.focus({ preventScroll: true });
                }}
              >
                {option}
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
