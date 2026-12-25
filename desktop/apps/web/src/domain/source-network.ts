import type { Measurement, SourceReason } from '../../../../contracts/source-network';

export const sourceReasons: Record<SourceReason, string> = {
  ok: '正常完成',
  bot_challenge: '要求人机验证',
  access_denied: '来源拒绝访问',
  access_required: '需要登录',
  cookie_invalid: '下载登录不可用',
  origin_required: '需要播放凭证',
  region_restricted: '地区受限',
  content_blocked: '版权受限',
  rate_limited: '请求频率受限',
  unavailable: '片源不可用',
  proxy_auth: '代理需要认证',
  connection_timeout: '连接超时',
  timeout: '本地等待超时',
  dns_failed: '地址解析失败',
  certificate_failed: '证书校验失败',
  connection_failed: '连接失败',
  format_unavailable: '无可用格式',
  other: '未完成，原因未确认',
};
export const probeStatus: Record<Measurement['status'], string> = {
  ok: '已连通',
  redirect: '返回重定向',
  denied: '拒绝访问',
  limited: '请求受限',
  proxy_auth: '代理需要认证',
  timeout: '连接超时',
  connection: '连接失败',
  route_error: '代理配置不可用',
  unexpected: '响应异常',
};
export const probeRoute: Record<Measurement['route'], string> = {
  application: '应用代理',
  system: '系统代理',
  environment: '环境代理规则',
  direct: '系统直连',
  unknown: '路径未确认',
};

export function comparePlayback(guest: string, account: string) {
  if (!guest || !account) return '';
  if (guest === 'play' && account === 'play')
    return '两次均可播放。如果下载器仍受限，请对照片源、时间和代理分流。';
  if (account === 'play')
    return '只有登录窗口能播，登录状态可能影响播放。浏览器登录信息不会同步给下载器。';
  if (guest === 'play') return '只有未登录窗口能播。请核对账号的观看权限与浏览器设置。';
  if (guest === 'challenge' && account === 'challenge')
    return '两个窗口均要求验证。请在官网按提示处理，暂缓批量重试。';
  return '两个窗口都未能播放。请核对官网提示、视频可见性和网络，尚不能确定原因。';
}

export function formatElapsed(ms: number) {
  return ms >= 1000 ? (ms / 1000).toFixed(2) + ' 秒' : ms + ' 毫秒';
}
