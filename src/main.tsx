import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('页面上缺少 id 为 root 的元素');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
