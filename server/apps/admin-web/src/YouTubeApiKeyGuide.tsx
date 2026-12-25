import { Link } from './shared';
import { Button, Notice } from '@videobuddy/platform-ui';
import { Drawer } from '@videobuddy/platform-ui/components/ui/Drawer';
import { ArrowUpRight } from 'lucide-react';

export function YouTubeApiKeyGuide({ onClose }: { onClose: () => void }) {
  return (
    <Drawer
      title="申请 YouTube API Key"
      description="在 Google Cloud 创建密钥，为资源库开通公开频道与视频资料查询。"
      onClose={onClose}
      footer={<Button onClick={onClose}>返回设置</Button>}
    >
      <div className="resource-key-guide">
        <div className="resource-actions">
          <Button asChild variant="primary">
            <Link
              href="https://console.cloud.google.com/apis/credentials"
              target="_blank"
              rel="noopener noreferrer"
            >
              前往申请 API Key
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild>
            <Link
              href="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
              target="_blank"
              rel="noopener noreferrer"
            >
              启用 YouTube API
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </Button>
        </div>
        <ol className="resource-key-guide-steps" aria-label="API Key 申请步骤">
          <li>
            <h3>选择 Google Cloud 项目</h3>
            <p>登录后，在页面顶部选择项目。已有 YouTube OAuth 配置时，可以使用同一个项目。</p>
          </li>
          <li>
            <h3>启用 YouTube Data API v3</h3>
            <p>点击上方“启用 YouTube API”，确认项目后点击“启用”。如果显示“管理”，说明已经启用。</p>
          </li>
          <li>
            <h3>进入 API 密钥创建页</h3>
            <p>
              点击“前往申请 API Key”，进入凭证管理，选择“创建凭证 → API
              密钥”；部分界面显示为“创建凭据”。名称可填写“VideoHub 资源库”。
            </p>
          </li>
          <li>
            <h3>限制密钥的使用范围</h3>
            <p>
              应用限制选择“IP 地址”，填入采集服务器的实际公网出口 IP；通过代理访问 Google
              时，填写代理出口 IP。本地调试需要另外允许电脑的公网出口 IP。
            </p>
            <p>
              在“可以使用此密钥访问的 API”或“API 限制”中，仅勾选“YouTube Data API
              v3”，点击“确定”，再点击“创建”或“保存”。
            </p>
          </li>
          <li>
            <h3>返回 API 连接完成配置</h3>
            <p>
              在已连接真实服务的页面，将生成的 Key 填入“YouTube API
              Key”，点击“保存凭据”，再点击“测试连接”。
            </p>
          </li>
        </ol>
        <Notice>
          公开资料查询使用 API Key。client_secret.json 用于 OAuth
          账号授权，请保留给频道登录与上传功能。
        </Notice>
        <div className="resource-key-guide-footer">
          <Button asChild variant="ghost">
            <Link
              href="https://developers.google.com/youtube/registering_an_application"
              target="_blank"
              rel="noopener noreferrer"
            >
              查看官方说明
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </div>
    </Drawer>
  );
}
