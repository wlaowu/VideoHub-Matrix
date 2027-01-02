import icon from '../../../../../crates/desktop-shell/icons/brand/icon-ui.svg';
import sidebar from '../../../../../crates/desktop-shell/icons/brand/sidebar.svg';
import sidebarDark from '../../../../../crates/desktop-shell/icons/brand/sidebar-dark.svg';
import logo from '../../../../../crates/desktop-shell/icons/brand/logo.svg';
import logoDark from '../../../../../crates/desktop-shell/icons/brand/logo-dark.svg';
import wordmark from '../../../../../crates/desktop-shell/icons/brand/wordmark.svg';
import wordmarkDark from '../../../../../crates/desktop-shell/icons/brand/wordmark-dark.svg';

const variants = {
  sidebar: { light: sidebar, dark: sidebarDark, width: 204, height: 40 },
  logo: { light: logo, dark: logoDark, width: 280, height: 40 },
  wordmark: { light: wordmark, dark: wordmarkDark, width: 180, height: 18 },
};

export function Brand({ variant }: { variant: keyof typeof variants | 'icon' }) {
  if (variant === 'icon')
    return <img className="station-mark" src={icon} width={40} height={40} alt="VideoHub Matrix" />;
  const { light, dark, width, height } = variants[variant];
  return (
    <span className="station-brand" translate="no">
      <img src={light} width={width} height={height} alt="VideoHub Matrix" />
      <img src={dark} width={width} height={height} alt="VideoHub Matrix" />
    </span>
  );
}
