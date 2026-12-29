import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

interface Props {
  moduleKey: string;
  children: React.ReactNode;
}

/**
 * Lightweight crash guard wrapping lazy-loaded studio modules.
 * Renders children identically when healthy; prevents one module error from blanking the entire app.
 */
export class ModuleErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error): void {
    console.error(`[Mithramandali Studio] Module "${this.props.moduleKey}" crashed:`, error);
  }

  componentDidUpdate(prevProps: Props): void {
    if (prevProps.moduleKey !== this.props.moduleKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="mx-auto my-12 max-w-md rounded-2xl border border-[#D4AF37]/30 bg-[#12141A]/90 p-6 text-center space-y-3 shadow-2xl"
        >
          <AlertTriangle className="w-7 h-7 text-[#D4AF37] mx-auto" />
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[#F5F2EB]">
              Module temporarily paused
            </h3>
            <p className="text-xs text-zinc-400 break-words">{this.state.message}</p>
          </div>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#D4AF37] px-4 py-1.5 text-xs font-semibold text-[#111215] hover:bg-[#E0BE4C] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Retry Module
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
