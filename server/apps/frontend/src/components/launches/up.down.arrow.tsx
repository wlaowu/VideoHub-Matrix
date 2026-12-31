import { FC, useCallback } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { ChevronUpIcon } from '@gitroom/frontend/components/ui/icons';
import { Button } from '@gitroom/frontend/components/matrix/ui';

const Arrow: FC<{
  flip: boolean;
}> = (props) => {
  const { flip } = props;
  return (
    <ChevronUpIcon
      style={{
        transform: !flip ? 'rotate(180deg)' : '',
      }}
    />
  );
};
export const UpDownArrow: FC<{
  isUp: boolean;
  isDown: boolean;
  onChange: (type: 'up' | 'down') => void;
}> = (props) => {
  const { isUp, isDown, onChange } = props;
  const t = useT();
  const changePosition = useCallback(
    (type: 'up' | 'down') => () => {
      onChange(type);
    },
    [],
  );
  return (
    <div className="flex flex-col gap-[8px] pt-[8px]">
      <Button
        variant="icon"
        type="button"
        aria-label={t('move_up', 'Move up')}
        onClick={changePosition('up')}
        disabled={!isUp}
        className="w-[20px] h-[20px] p-0"
      >
        <Arrow flip={true} />
      </Button>
      <Button
        variant="icon"
        type="button"
        aria-label={t('move_down', 'Move down')}
        onClick={changePosition('down')}
        disabled={!isDown}
        className="w-[20px] h-[20px] p-0"
      >
        <Arrow flip={false} />
      </Button>
    </div>
  );
};
