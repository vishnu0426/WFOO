/**
 * Keeps one broken screen from blanking the whole app: shows what happened and lets the user carry on elsewhere.
 * Resets when `resetKey` (the current section) changes. The reference code lets support find the crash in the browser console and logs.
 */
import { Component, type ReactNode } from 'react';
import { StatePage } from './StatePage';
import { t as tr } from '../../i18n';

/** a screen's code could not be downloaded: usually a new version was released while this page was open, and only a reload fixes it */
const isStale = (e: Error) => /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i.test(e.message);
const refCode = () => Math.random().toString(36).slice(2, 8).toUpperCase();

export class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null; ref: string }> {
  state = { error: null as Error | null, ref: '' };
  static getDerivedStateFromError(error: Error) { return { error, ref: refCode() }; }
  componentDidCatch(error: Error) { console.error(`[ui] screen crashed (ref ${this.state.ref}):`, error); }
  componentDidUpdate(prev: { resetKey: string }) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    const { error, ref } = this.state;
    if (!error) return this.props.children;
    const where = typeof location !== 'undefined' ? location.pathname : '';
    if (isStale(error)) return (
      <StatePage kind="crash" title="This screen needs a refresh" detail={`Reference ${ref}`}
        actions={[{ label: 'Reload', onClick: () => location.reload(), primary: true }]}>
        <p>A newer version may have been released while this page was open, or the connection dropped while the screen was loading.</p>
      </StatePage>
    );
    return (
      <StatePage kind="crash" title={tr("a.ErrorBoundary.thisScreenHitAProblem")} detail={`Reference ${ref}`}
        copyText={`Reference ${ref}
Screen ${where}
${error.message}
${new Date().toISOString()}`}
        actions={[{ label: tr("a.ErrorBoundary.tryAgain"), onClick: () => this.setState({ error: null }), primary: true }, { label: tr("a.App.returnToOverview"), onClick: () => { history.pushState(null, '', '/overview'); location.reload(); } }]}>
        <p>{error.message}</p>
        <p className="mt-1.5">{tr("a.ErrorBoundary.otherScreensStillWorkTry")}</p>
      </StatePage>
    );
  }
}
