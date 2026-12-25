import type { useDraftNavigation } from '../hooks/useDraftNavigation';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Button as PrimitiveButton } from './ui/primitives/button';

export function UnsavedChangesDialog({
  navigation,
}: {
  navigation: ReturnType<typeof useDraftNavigation>;
}) {
  return (
    <ConfirmationDialog
      title="保存当前修改？"
      busy={navigation.saving}
      cancel={navigation.cancel}
      confirmLabel="保存并继续"
      confirm={() => void navigation.saveAndContinue()}
      extraActions={
        <PrimitiveButton disabled={navigation.saving} onClick={navigation.discardAndContinue}>
          放弃修改
        </PrimitiveButton>
      }
    >
      <p>当前内容尚未保存。保存后继续，或放弃此次修改。</p>
      {navigation.failed && (
        <p className="error" role="alert">
          保存未完成，修改仍然保留。请取消后检查表单并重试。
        </p>
      )}
    </ConfirmationDialog>
  );
}
