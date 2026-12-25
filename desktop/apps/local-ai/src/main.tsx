import { createRoot } from 'react-dom/client';
import { ControlPage } from './components/ControlPage';
import '../../web/src/styles.css';
import './styles.css';

const media = window.matchMedia('(prefers-color-scheme: dark)');
const theme = () => {
  document.documentElement.dataset.theme = media.matches ? 'dark' : 'light';
};
theme();
media.addEventListener('change', theme);
const root = document.getElementById('root');
if (!root) throw new Error('控制页入口不存在。');
createRoot(root).render(<ControlPage />);
