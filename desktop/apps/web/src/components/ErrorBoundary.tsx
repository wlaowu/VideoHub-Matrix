import { reportFrontendError } from '../api/diagnostics';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button as PrimitiveButton } from './ui/primitives/button';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    reportFrontendError('react_boundary', error, info.componentStack ?? '');
  }
  render() {
    if (this.state.failed)
      return (
        <main className="fatal">
          <h1>页面暂时无法显示</h1>
          <p>请重新打开页面后再试。</p>
          <PrimitiveButton onClick={() => window.location.reload()}>重新打开</PrimitiveButton>
        </main>
      );
    return this.props.children;
  }
}
