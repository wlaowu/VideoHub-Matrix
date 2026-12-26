import { useRef, type ComponentProps } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from './primitives/button';
import { Input } from './primitives/input';
import { cn } from './primitives/utils';

export function NumberInput({
  onValueChange,
  density,
  className = '',
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'ref' | 'onChange'> & {
  onValueChange: (value: string) => void;
  density?: 'default' | 'compact';
}) {
  const input = useRef<HTMLInputElement>(null);
  const step = (direction: number) => {
    const node = input.current;
    if (!node || node.disabled || node.readOnly) return;
    if (direction > 0) node.stepUp();
    else node.stepDown();
    onValueChange(node.value);
    node.focus();
  };
  return (
    <div className="ui-number-input" data-density={density}>
      <Input
        {...props}
        ref={input}
        type="number"
        autoComplete={props.autoComplete ?? 'off'}
        className={cn('ui-input', className)}
        onChange={(event) => onValueChange(event.target.value)}
      />
      <div className="ui-number-actions">
        <Button
          type="button"
          variant="ghost"
          size="none"
          aria-label={`减少${props['aria-label'] ?? ''}`}
          disabled={props.disabled || props.readOnly}
          onClick={() => step(-1)}
        >
          <Minus size={13} aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="none"
          aria-label={`增加${props['aria-label'] ?? ''}`}
          disabled={props.disabled || props.readOnly}
          onClick={() => step(1)}
        >
          <Plus size={13} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
