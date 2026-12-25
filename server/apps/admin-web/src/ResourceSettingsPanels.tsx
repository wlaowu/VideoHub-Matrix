import { useState, type ReactNode } from 'react';
import { Button, StatusLabel } from '@videobuddy/platform-ui';
import { BookOpen, KeyRound, ListFilter, SlidersHorizontal } from 'lucide-react';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '@videobuddy/platform-ui/console/primitives/tabs';
import { sectionKey, useWorkspaceSection } from './useWorkspaceSection';
import { YouTubeApiKeyGuide } from './YouTubeApiKeyGuide';

const settingsLabel = '资源库设置工作区';
export const connectionQuery =
  '?' + new URLSearchParams({ [sectionKey(settingsLabel)]: 'connection' });

export function ResourceSettingsPanels({
  collection,
  rules,
  connection,
  dirty,
}: {
  collection: ReactNode;
  rules: ReactNode;
  connection: ReactNode;
  dirty: boolean;
}) {
  const [guideOpen, setGuideOpen] = useState(false);
  const [panel, setPanel] = useWorkspaceSection(settingsLabel, 'collection', [
    'collection',
    'rules',
    'connection',
  ] as const);
  return (
    <Tabs value={panel} onValueChange={setPanel} className="resource-settings-workspace">
      <div className="resource-settings-tabs">
        <div className="resource-settings-navigation">
          <div className="resource-settings-tab-scroll">
            <TabsList variant="line" aria-label="资源库设置">
              <TabsTrigger value="collection">
                <SlidersHorizontal size={14} aria-hidden="true" />
                采集设置
              </TabsTrigger>
              <TabsTrigger value="rules">
                <ListFilter size={14} aria-hidden="true" />
                筛选规则
              </TabsTrigger>
              <TabsTrigger value="connection">
                <KeyRound size={14} aria-hidden="true" />
                API 连接
              </TabsTrigger>
            </TabsList>
          </div>
          <div className="resource-settings-tab-actions">
            {dirty && (
              <StatusLabel tone="warning" size="compact">
                有未保存的设置
              </StatusLabel>
            )}
            <Button
              type="button"
              variant="secondary"
              aria-haspopup="dialog"
              onClick={() => setGuideOpen(true)}
            >
              <BookOpen size={15} aria-hidden="true" />
              申请 API Key
            </Button>
          </div>
        </div>
      </div>
      <TabsContent value="collection" forceMount hidden={panel !== 'collection'}>
        {collection}
      </TabsContent>
      <TabsContent value="rules" forceMount hidden={panel !== 'rules'}>
        {rules}
      </TabsContent>
      <TabsContent value="connection" forceMount hidden={panel !== 'connection'}>
        {connection}
      </TabsContent>
      {guideOpen && <YouTubeApiKeyGuide onClose={() => setGuideOpen(false)} />}
    </Tabs>
  );
}
